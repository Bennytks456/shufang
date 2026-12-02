#!/usr/bin/env python3
"""自动同步：桌面上的书 → 每章单独加密 → 有变化才上传到 shufang-data 仓库。

密钥和本地仓库都放在 ~/.shufang/，不进任何 git 仓库。
加密：PBKDF2-SHA256(密钥, 盐, 200000 次) → AES-256-GCM。

上传的东西（手机 V15.5.0 起只下载改过的章）：
  ver.json     版本号，手机先看这个，没变就不用往下拿
  idx.bin      b"SF2" + 盐(16) + iv(12) + 密文：目录（每本书的章名、每章的文件编号、封面编号）
  c/<编号>.bin  iv(12) + 密文：一章（或一张封面），gzip 过的 JSON
  盐固定存在 ~/.shufang/盐2.bin，钥匙不变，没改的章文件就不用重写、不用重传。
  文件编号 = HMAC(钥匙, 章节内容) 前 24 位，看不出是哪一章。
  （2026-12-02 起不再生成整包 lib.bin，V15.5.0 之前的旧版书房不能再同步。）

还在写的章先不传：
  定时任务跑的时候，章节文件「最近 10 分钟改过」就当它还在写——
  改到一半的章先沿用上次传的那一版，新的一章先不出现，等停笔 10 分钟后再传。
  手动运行（open ~/.shufang/书房同步.app，或直接跑这个脚本）= 马上全部上传，不等。
  怎么分辨：定时任务会先放一个记号 ~/.shufang/.auto 再叫醒同步；没有记号就是手动。

参数：--now 马上全部上传  --auto 当成定时任务  --force 没变化也重传  --dry 只看不传
"""
import gzip, hashlib, hmac, json, os, re, secrets, subprocess, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import importlib.util
spec = importlib.util.spec_from_file_location("exp", Path(__file__).resolve().parent / "导出我的书.py")
exp = importlib.util.module_from_spec(spec); spec.loader.exec_module(exp)

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

HOME = Path.home() / ".shufang"
KEYFILE = HOME / "密钥.txt"
SALT2 = HOME / "盐2.bin"
REPO = HOME / "data"
STATE = HOME / "已上传.json"    # 每个章节文件上次传的是哪一版
STAMP = HOME / "上次同步.txt"
AUTO_MARK = HOME / ".auto"
HOLD = 10 * 60                  # 最近 10 分钟改过 = 还在写
REMOTE = "https://github.com/Bennytks456/shufang-data.git"
# 网络卡住（每秒不到 1 KB 持续 60 秒）就放弃，不会一直挂着；也不弹出要密码的提示
GIT = ["git", "-c", "user.name=Bennytks456", "-c", "user.email=bennytks456@users.noreply.github.com",
       "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=60"]
GIT_ENV = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # 去掉容易看错的 I L O 0 1


def get_key():
    HOME.mkdir(exist_ok=True)
    if not KEYFILE.exists():
        k = "-".join("".join(secrets.choice(ALPHA) for _ in range(4)) for _ in range(5))
        KEYFILE.write_text(k + "\n", "utf-8")
        os.chmod(KEYFILE, 0o600)
    return KEYFILE.read_text("utf-8").strip()


def norm(k):
    return "".join(c for c in k.upper() if c.isalnum())


def split_key(key):
    if not SALT2.exists():
        SALT2.write_bytes(secrets.token_bytes(16))
        os.chmod(SALT2, 0o600)
    salt = SALT2.read_bytes()
    return salt, hashlib.pbkdf2_hmac("sha256", norm(key).encode(), salt, 200000, 32)


def chapter_raw(ch):
    # 手机那边用 JSON.stringify({t, v, x}) 算同一个编号，格式要一模一样
    return json.dumps({"t": ch["t"], "v": ch["v"], "x": ch["x"]}, ensure_ascii=False, separators=(",", ":")).encode()


def title_of(f):
    return re.sub(r"_", " ", f.stem, count=1).replace("_", " ")


def log(*a):
    print(time.strftime("%m-%d %H:%M"), *a, flush=True)


LAST_SAID = HOME / ".上一句"


def log_idle(msg):
    """「没有变化」这类话，跟上一句一样就不重复写，日志里只留有事的。"""
    try:
        if LAST_SAID.read_text("utf-8") == msg:
            return
    except OSError:
        pass
    log(msg)
    LAST_SAID.write_text(msg, "utf-8")


def is_auto():
    """定时任务会先放一个记号再叫醒同步；没有记号 = 手动运行 = 马上全部上传"""
    if "--auto" in sys.argv:
        return True
    if "--now" in sys.argv:
        return False
    try:
        fresh = time.time() - AUTO_MARK.stat().st_mtime < 120
        AUTO_MARK.unlink()
        return fresh
    except OSError:
        return False


def load_state():
    try:
        d = json.loads(STATE.read_text("utf-8"))
        return d if isinstance(d, dict) else None
    except Exception:
        return None


def plan(scanned, ids, state, hold):
    """每本书这次用哪些章。没变的沿用上次那一版；还在写的先不传；其余重新读。"""
    now = time.time()
    books, held = [], 0
    for book, files in scanned:
        bid = ids[book.name]
        items = []
        for vol, f in files:
            st = f.stat()
            k = f"{bid}/{vol.name}/{f.name}"
            prev = state.get(k)
            same = bool(prev) and prev.get("m") == st.st_mtime_ns and prev.get("s") == st.st_size
            if not same and hold and 0 <= now - st.st_mtime < hold:
                held += 1
                if not prev:
                    continue      # 新的一章还在写：先不出现
                same = True       # 改到一半：先沿用上次传的那一版
            items.append({"k": k, "prev": prev if same else None, "vol": vol, "f": f, "st": st})
        books.append((book, bid, items))
    return books, held


def digest_of(books, aliases, excluded):
    """这次要传的内容的指纹，只看文件修改时间和大小，不读文件。跟上次一样就不用传。"""
    sig = []
    for book, bid, items in books:
        rows = [[it["k"], it["prev"]["m"], it["prev"]["s"]] if it["prev"]
                else [it["k"], it["st"].st_mtime_ns, it["st"].st_size] for it in items]
        sig.append([bid, book.name, exp.cover_stamp(book), rows])
    return hashlib.sha256(json.dumps([sig, sorted(aliases.items()), excluded], ensure_ascii=False).encode()).hexdigest()[:16]


def build(books, key, outdir, state, aliases, excluded):
    """写加密的章节文件和目录。没变的章不重写；用不到的旧文件删掉。"""
    salt, dk = split_key(key)
    aes = AESGCM(dk)
    enc = lambda data: (lambda iv: iv + aes.encrypt(iv, data, None))(secrets.token_bytes(12))
    cdir = outdir / "c"
    cdir.mkdir(parents=True, exist_ok=True)
    new_state, used, out = {}, set(), []
    stats = {"new": 0, "removed": 0, "chapters": 0}

    def put(raw, level):
        f = hmac.new(dk, raw, "sha256").hexdigest()[:24]
        path = cdir / f"{f}.bin"
        if not path.exists():
            path.write_bytes(enc(gzip.compress(raw, level))); stats["new"] += 1
        used.add(path.name)
        return f

    for book, bid, items in books:
        ents = []
        for it in items:
            prev = it["prev"]
            if prev and (cdir / f"{prev['f']}.bin").exists():
                ent = prev
                used.add(f"{prev['f']}.bin")
            else:
                ch = {"t": title_of(it["f"]), "v": exp.vol_title(it["vol"]), "x": exp.clean(it["f"].read_text("utf-8"))}
                ent = {"m": it["st"].st_mtime_ns, "s": it["st"].st_size, "t": ch["t"], "v": ch["v"], "f": put(chapter_raw(ch), 9)}
            new_state[it["k"]] = ent
            ents.append(ent)
        if not ents:
            continue
        cover, cf = None, exp.cover_file(book)
        if cf:
            ck, cs = "@cover/" + bid, exp.cover_stamp(book)
            pc = state.get(ck)
            if pc and pc.get("stamp") == cs and (cdir / f"{pc['f']}.bin").exists():
                cover = pc["f"]            # 封面没换：不用重新转图
                used.add(f"{cover}.bin")
            else:
                try:
                    cover = put(exp.cover_data(cf).encode(), 6)
                except Exception as e:
                    print("封面转换失败：", cf, e)
            if cover:
                new_state[ck] = {"stamp": cs, "f": cover}
        title = book.name.replace("_", " ")
        # 书的指纹：书名、封面、每章的内容编号和修改时间，任何一个变了手机都会更新这本书
        h = hashlib.sha256(json.dumps([title, cover, [[e["t"], e["v"], e["f"], e["m"]] for e in ents]],
                                      ensure_ascii=False).encode()).hexdigest()[:16]
        entry = {"key": bid, "title": title, "h": h, "chapters": [{"t": e["t"], "v": e["v"], "f": e["f"]} for e in ents]}
        if cover:
            entry["cover"] = cover
        out.append(entry)
        stats["chapters"] += len(ents)

    idx = {"format": "shufang2", "exportedAt": int(time.time()), "books": out, "excluded": excluded, "aliases": aliases}
    (outdir / "idx.bin").write_bytes(b"SF2" + salt + enc(gzip.compress(json.dumps(idx, ensure_ascii=False).encode(), 9)))
    for path in cdir.glob("*.bin"):
        if path.name not in used:
            path.unlink(); stats["removed"] += 1
    return new_state, out, stats


def publish(digest):
    """推到 GitHub。网上和本机都只留现在这一版。"""
    (REPO / "lib.bin").unlink(missing_ok=True)   # 以前的整包，不再用
    (REPO / "ver.json").write_text(json.dumps({"v": digest, "at": int(time.time()), "s": 2}))
    (REPO / ".nojekyll").write_text("")
    run = lambda *c, t=60: subprocess.run([*GIT, *c], cwd=REPO, check=True, capture_output=True, text=True, env=GIT_ENV, timeout=t)
    if not (REPO / ".git").exists():
        run("init", "-q", "-b", "main"); run("remote", "add", "origin", REMOTE)
    # 每次都做一个没有历史的新提交，旧版本不堆在网上
    run("add", "-A")
    tree = run("write-tree").stdout.strip()
    commit = run("commit-tree", tree, "-m", f"sync {digest}").stdout.strip()
    run("update-ref", "refs/heads/main", commit)
    run("symbolic-ref", "HEAD", "refs/heads/main")
    run("push", "-q", "-f", "origin", "main", t=300)
    # 本机的旧版本马上清掉（以前没清，攒到过 6 GB）
    run("reflog", "expire", "--expire=now", "--all")
    run("gc", "-q", "--prune=now", t=300)


def main():
    key = get_key()
    (HOME / "最后一次检查.txt").write_text(time.strftime("%Y-%m-%d %H:%M:%S") + "\n", "utf-8")  # 定时任务还在跑的证据
    scanned = exp.scan()
    ids, aliases = exp.assign_ids(scanned)
    state = load_state()
    auto = is_auto()
    if state is None:
        auto = False    # 还没有上传记录（第一次用）：全部照现在的样子传
    books, held = plan(scanned, ids, state or {}, HOLD if auto else 0)
    excluded = exp.excluded_keys()
    digest = digest_of(books, aliases, excluded)
    note = f"（{held} 章还在写，先不传）" if held else ""
    if STAMP.exists() and STAMP.read_text().strip() == digest and "--force" not in sys.argv:
        log_idle("没有变化" + note); return
    if "--dry" in sys.argv:
        log(f"试跑：读到 {len(books)} 本{note}"); return
    REPO.mkdir(parents=True, exist_ok=True)
    new_state, out, stats = build(books, key, REPO, state or {}, aliases, excluded)
    publish(digest)
    STATE.write_text(json.dumps(new_state, ensure_ascii=False), "utf-8")
    STAMP.write_text(digest)
    log(f"已上传 {len(out)} 本 {stats['chapters']} 章（新写 {stats['new']} 个、删掉 {stats['removed']} 个）" + note)
    LAST_SAID.unlink(missing_ok=True)  # 上传之后的第一句「没有变化」还是会记一次


if __name__ == "__main__":
    import signal
    signal.signal(signal.SIGALRM, lambda *a: (log("超过 15 分钟没跑完，这次先放弃，下次再试"), os._exit(1)))
    signal.alarm(15 * 60)  # 整个同步最多跑 15 分钟，免得卡住后面每一次
    try:
        main()
    except subprocess.TimeoutExpired as e:
        log(f"上传超时（{' '.join(map(str, e.cmd[-4:]))}），下次再试")
    except subprocess.CalledProcessError as e:
        log(f"上传失败：{(e.stderr or '').strip()[:200]}，下次再试")
