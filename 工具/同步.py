#!/usr/bin/env python3
"""自动同步：桌面上的书 → 每章单独加密 → 有变化马上上传到 shufang-data 仓库。

密钥和本地仓库都放在 ~/.shufang/，不进任何 git 仓库。
加密：PBKDF2-SHA256(密钥, 盐, 200000 次) → AES-256-GCM。

上传的东西（手机只下载改过的章）：
  ver.json     版本号，手机先看这个，没变就不用往下拿
  idx.bin      b"SF2" + 盐(16) + iv(12) + 密文：目录（每本书的章名、每章的文件编号、封面编号）
  c/<编号>.bin  iv(12) + 密文：一章（或一张封面），gzip 过的 JSON
  盐固定存在 ~/.shufang/盐2.bin，钥匙不变，没改的章文件就不用重写、不用重传。
  文件编号 = HMAC(钥匙, 章节内容) 前 24 位，看不出是哪一章。

一改就传（2026-12-19 用户说「我不要等了」）：
  不带参数运行（定时任务叫起来的就是这样）= 先整套查一次，然后盯着所有章节文件，每 2 秒看一眼修改时间和大小，
  一变就上传，哪怕那一章还在写（两次上传最少隔 GAP 秒）。没变化也每 5 分钟整套查一次。
  每 2 小时原地重新启动一次；脚本改过、停手 30 秒、语法没错，也会原地换上新的。
  定时任务每 20 秒用 lockf 试 ~/.shufang/.watch.lock，没人占着（程序倒了、刚开机）才把它叫起来。
  传到两个分支：live 每次都传，手机直接读它，传完马上就有；
  main（网页托管，旧版手机和问不到 GitHub 接口时的后路）最多 10 分钟传一次，因为 GitHub 每小时只让网页重建 10 次。
  以前有过「停笔 10 分钟才传」的规矩（HOLD、.auto 记号），用户三次问「为什么书房里还没有」，12-18 取消，12-22 把代码也删了。

出了错怎么办：
  每一趟的结果记在 ~/.shufang/最后一次成功.txt（成功的时间）；连着失败时日志里每小时再说一次；
  不是网络问题（登录掉了、读不了桌面这类等也等不好的）连着失败 10 分钟，弹一条系统通知。
  本机的仓库坏了会自己删掉重做；书的编号、密钥读不出来就停下不传，绝不自己另造一套。

手机笔记（V16.2.0 起）：
  手机把用户在书房里记的笔记加密后放到同一个仓库的 inbox 分支（notes.bin，b"SN1" + 盐 + iv + 密文）。
  这里每 5 分钟去看一眼，有新的就解开，写进每本书的 .草稿/手机笔记.md，给写书的会话读。
  会话处理完一条，在 .草稿/手机笔记_处理记录.md 里记一行「- [编号]：怎么处理的」，下次同步会回传给手机。

参数（带任何一个都只跑一次、不盯）：--once 只跑一次（--now、--auto 是以前的写法，效果一样）
  --force 没变化也重传    --dry 只算不传（书的编号文件、手机笔记文件照常会更新）
"""
import fcntl, gzip, hashlib, hmac, json, os, re, secrets, shutil, signal, subprocess, sys, time
import urllib.error, urllib.request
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
REMOTE = os.environ.get("SHUFANG_REMOTE") or "https://github.com/Bennytks456/shufang-data.git"   # 测试时用环境变量换成本机的假仓库
SLUG = "Bennytks456/shufang-data"
INBOX = HOME / "收到的笔记.json"   # 手机上次送来的那一版笔记
LOCK = HOME / ".锁"                # 同一时间只让一个同步在动本地仓库
WATCH_LOCK = HOME / ".watch.lock"   # 盯着的那个程序一直占着这把锁；定时任务用 lockf 试这把锁，占着就不再叫
MAIN_STAMP = HOME / "上次传网页.json"  # main 分支（网页托管）上次传的是哪一版、什么时候
POLL = 2            # 盯着的时候，每几秒看一眼文件
SETTLE = 8          # 文件一直在变，最多等这么多秒就先传
GAP = 20            # 两次上传最少隔几秒（一直在写的章，这么久传一次）
IDLE_EVERY = 300    # 没有变化也每 5 分钟整套查一次：收手机笔记、处理记录、把网页托管那边补齐
MAIN_GAP = 600      # 网页托管（main 分支）最多 10 分钟传一次：GitHub 说网页每小时最多重建 10 次，这样一小时 6 次
GC_EVERY = 3600     # 本机仓库一小时整理一次（以前每次推 main 都整理，等于每 5 分钟把 16 MB 重写一遍）
RELOAD_SETTLE = 30  # 脚本改过以后，停手这么多秒才换上新的（分几步改的时候不会半路换上去）
OK_FILE = HOME / "最后一次成功.txt"     # 最近一趟没出错是什么时候
FAIL_FILE = HOME / ".连续失败"          # 从什么时候开始连着失败、上次提醒是什么时候
LIFE = 2 * 3600     # 盯这么久就原地重新启动一次（换个干净的进程）；脚本改过也马上原地重启，中间不留空档
LOG = HOME / "同步日志.txt"
LOG_MAX, LOG_KEEP = 600_000, 3000   # 日志超过这么多字节，就只留最后这么多行
NOTE_FILE, DONE_FILE = "手机笔记.md", "手机笔记_处理记录.md"
DONE_RE = re.compile(r"^\s*[-*]\s*\[?([0-9a-z]{6,16})\]?\s*[:：]\s*(.+?)\s*$")
# 网络卡住（每秒不到 1 KB 持续 60 秒）就放弃，不会一直挂着；也不弹出要密码的提示
GIT = ["git", "-c", "user.name=Bennytks456", "-c", "user.email=bennytks456@users.noreply.github.com",
       "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=60"]
GIT_ENV = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # 去掉容易看错的 I L O 0 1


def get_key():
    HOME.mkdir(exist_ok=True)
    if not KEYFILE.exists():
        if STATE.exists() or (REPO / "idx.bin").exists():
            # 已经传过书了，密钥文件却不见了：悄悄造一把新的，手机上那把就对不上了
            raise RuntimeError("密钥文件 ~/.shufang/密钥.txt 不见了。从手机「管理 → 同步密钥」抄回来放好再同步")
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
    k = (norm(key), salt)
    if k not in _KEYS:          # 故意算得很慢（防暴力破解）：同一把钥匙只算一次，不用每次上传都算
        _KEYS.clear()
        _KEYS[k] = hashlib.pbkdf2_hmac("sha256", norm(key).encode(), salt, 200000, 32)
    return salt, _KEYS[k]


_KEYS = {}


def key_id(dk):
    """这把钥匙的记号（不是钥匙本身）：记在上传记录里，钥匙或盐换过就看得出来。"""
    return hmac.new(dk, b"kid", "sha256").hexdigest()[:8]


def chapter_raw(ch):
    # 手机那边用 JSON.stringify({t, v, x}) 算同一个编号，格式要一模一样
    return json.dumps({"t": ch["t"], "v": ch["v"], "x": ch["x"]}, ensure_ascii=False, separators=(",", ":")).encode()


def title_of(f):
    return re.sub(r"_", " ", f.stem, count=1).replace("_", " ")


def log(*a):
    print(time.strftime("%m-%d %H:%M:%S"), *a, flush=True)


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


def load_state():
    try:
        d = json.loads(STATE.read_text("utf-8"))
        return d if isinstance(d, dict) else None
    except Exception:
        return None


def fetch_inbox(sha):
    with urllib.request.urlopen(f"https://raw.githubusercontent.com/{SLUG}/{sha}/notes.bin", timeout=30) as r:
        return r.read()


def open_notes(raw, key):
    if raw[:3] != b"SN1":
        raise ValueError("笔记包格式不对")
    dk = hashlib.pbkdf2_hmac("sha256", norm(key).encode(), raw[3:19], 200000, 32)
    return json.loads(AESGCM(dk).decrypt(raw[19:31], raw[31:], None))


def pull_notes(key, check=True):
    """看手机有没有送来新的笔记。连不上、解不开，就沿用上次收到的。check=False：不联网，只用上次收到的。"""
    try:
        st = json.loads(INBOX.read_text("utf-8"))
    except Exception:
        st = {}
    if not check:
        return st
    try:
        out = subprocess.run([*GIT, "ls-remote", REMOTE, "refs/heads/inbox"], capture_output=True, text=True, env=GIT_ENV, timeout=30).stdout.split()
        sha = out[0] if out else ""
        if sha and sha != st.get("sha"):
            try:
                data = open_notes(fetch_inbox(sha), key)
                st = {"sha": sha, "at": data.get("at", 0), "books": data.get("books", {})}
                log(f"收到手机笔记：{sum(len(b.get('notes') or []) for b in st['books'].values())} 条")
            except urllib.error.HTTPError as e:
                if e.code != 404:
                    raise
                st["sha"] = sha   # 分支在，手机还没送过笔记
            exp.write_atomic(INBOX, json.dumps(st, ensure_ascii=False))
    except Exception:
        pass
    return st


def folders_by_key():
    """每本书的编号 → 它的文件夹（桌面上的，加上另外点名的）"""
    by_inode = exp.load_ids()["by_inode"]
    out = {}
    for d in [*exp.DESKTOP.iterdir(), *exp.extra_folders()]:
        if d.is_dir() and not d.name.startswith(".") and d.name not in exp.SKIP:
            out[by_inode.get(str(d.stat().st_ino), d.name)] = d
    return out


def note_lines(n):
    q = n.get("q", "")
    rows = [f"- 原文：「{q}{'…' if len(q) >= 50 else ''}」" + (f"（上一段：「{n['ctx']}{'…' if len(n['ctx']) >= 30 else ''}」）" if n.get("ctx") else "")]
    if n.get("s"):
        rows.append(f"- 选中的字：「{n['s']}」")
    rows.append(f"- 用户写的：{n.get('n') or '（没写字，只做了记号）'}")
    return rows


def write_note_files(st):
    """把手机笔记写进每本书的 .草稿/手机笔记.md。返回 {书: {笔记编号: 怎么处理的}}，回传给手机。"""
    handled, folders = {}, folders_by_key()
    when = time.strftime("%Y-%m-%d %H:%M", time.localtime(st.get("at", 0) / 1000)) if st.get("at") else "还没有"
    for key, b in (st.get("books") or {}).items():
        folder, notes = folders.get(key), b.get("notes") or []
        if not folder:
            continue
        path = folder / ".草稿" / NOTE_FILE
        if not notes and not path.exists():
            continue
        done = {}
        try:
            for line in (folder / ".草稿" / DONE_FILE).read_text("utf-8").splitlines():
                m = DONE_RE.match(line)
                if m:
                    done[m.group(1)] = m.group(2)
        except OSError:
            pass
        todo = [n for n in notes if n["id"] not in done]
        fin = [n for n in notes if n["id"] in done]
        out = [f"# 手机笔记：《{folder.name.replace('_', ' ')}》", "",
               "用户在书房 APP 里读这本书时记下的。这个文件由电脑自动生成，每次同步都会重写，**不要直接改它**。",
               f"处理完一条，就在同一个文件夹的「{DONE_FILE}」里加一行：`- [编号]：怎么处理的`（没有这个文件就新建）。",
               "记了以后，这一条下次同步会挪到「处理过的」，用户的手机上也会显示已处理。", "",
               f"手机上次送来：{when}　没处理 {len(todo)} 条，处理过 {len(fin)} 条", ""]
        if not notes:
            out.append("现在没有笔记。")
        if todo:
            out += ["## 没处理的", ""]
            for n in todo:
                out += [f"### [{n['id']}] {n.get('t', '')}", *note_lines(n), ""]
        if fin:
            out += ["## 处理过的（等用户在手机上删掉）", ""]
            for n in fin:
                out += [f"### [{n['id']}] {n.get('t', '')}", *note_lines(n), f"- 处理：{done[n['id']]}", ""]
            handled[key] = {n["id"]: done[n["id"]][:80] for n in fin}
        text = "\n".join(out).rstrip() + "\n"
        path.parent.mkdir(exist_ok=True)
        if not path.exists() or path.read_text("utf-8") != text:
            path.write_text(text, "utf-8")
    return handled


def plan(scanned, ids, state):
    """每本书这次用哪些章。修改时间和大小都没变的沿用上次那一版，其余重新读。"""
    books = []
    for book, files in scanned:
        bid = ids[book.name]
        items = []
        for vol, f in files:
            try:
                st = f.stat()
            except OSError:
                continue          # 扫完以后这个文件刚好被挪走、改名了：这次当它不在，下一趟就对了
            k = f"{bid}/{vol.name}/{f.name}"
            prev = state.get(k)
            same = bool(prev) and prev.get("m") == st.st_mtime_ns and prev.get("s") == st.st_size
            items.append({"k": k, "prev": prev if same else None, "vol": vol, "f": f, "st": st})
        books.append((book, bid, items))
    return books


def digest_of(books, aliases, excluded, inbox, kid=""):
    """这次要传的内容的指纹，只看文件修改时间和大小，不读文件。跟上次一样就不用传。"""
    sig = []
    for book, bid, items in books:
        if not items:
            continue   # 这本书这次一章都不传（头一章还在写）：等于还没有它，不用为它白传一次
        rows = [[it["k"], it["prev"]["m"], it["prev"]["s"]] if it["prev"]
                else [it["k"], it["st"].st_mtime_ns, it["st"].st_size] for it in items]
        sig.append([bid, book.name, exp.cover_stamp(book), rows])
    return hashlib.sha256(json.dumps([sig, sorted(aliases.items()), excluded, inbox, kid], ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]


def build(books, key, outdir, state, aliases, excluded, inbox):
    """写加密的章节文件和目录。没变的章不重写；用不到的旧文件删掉。"""
    salt, dk = split_key(key)
    aes = AESGCM(dk)
    enc = lambda data: (lambda iv: iv + aes.encrypt(iv, data, None))(secrets.token_bytes(12))
    cdir = outdir / "c"
    cdir.mkdir(parents=True, exist_ok=True)
    new_state, used, out = {"@kid": {"kid": key_id(dk)}}, set(), []
    stats = {"new": 0, "removed": 0, "chapters": 0, "retry": 0}
    for tmp in cdir.glob(".*.tmp"):
        tmp.unlink()                # 上次写到一半留下的

    def put(raw, level):
        f = hmac.new(dk, raw, "sha256").hexdigest()[:24]
        path = cdir / f"{f}.bin"
        if not path.exists():
            tmp = cdir / f".{f}.tmp"   # 先写临时文件再换名：写到一半被打断，不会留下半截的章（手机解不开，会报「密钥不对」）
            tmp.write_bytes(enc(gzip.compress(raw, level)))
            os.replace(tmp, path)
            stats["new"] += 1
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
                try:
                    text = it["f"].read_text("utf-8")
                except (OSError, UnicodeDecodeError) as e:
                    if isinstance(e, UnicodeDecodeError) and time.time() - it["st"].st_mtime > 120:
                        # 两分钟没人动它了，不是「正好写到一半」：照读得出来的传，读不出的字会显示成 �
                        text = it["f"].read_text("utf-8", errors="replace")
                        log_idle(f"《{book.name}》{it['f'].name} 里有读不出来的字（不是 UTF-8），照读得出来的部分传了")
                    else:
                        # 正好读到写了一半的文件（半个字），或者文件刚被挪走：这一章先用上次传的那版（没传过就先不出现），
                        # 别的章、别的书照传；记号留个尾巴，下一趟会再读它
                        stats["retry"] += 1
                        old = state.get(it["k"])
                        if old and (cdir / f"{old['f']}.bin").exists():
                            new_state[it["k"]] = old
                            used.add(f"{old['f']}.bin")
                            ents.append(old)
                        continue
                ch = {"t": title_of(it["f"]), "v": exp.vol_title(it["vol"]), "x": exp.clean(text)}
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

    idx = {"format": "shufang2", "exportedAt": int(time.time()), "books": out, "excluded": excluded, "aliases": aliases,
           "inbox": inbox}   # 手机笔记：电脑收到的是哪一版、哪些处理过了
    (outdir / "idx.bin").write_bytes(b"SF2" + salt + enc(gzip.compress(json.dumps(idx, ensure_ascii=False).encode(), 9)))
    for path in cdir.glob("*.bin"):
        if path.name not in used:
            path.unlink(); stats["removed"] += 1
    return new_state, out, stats


def publish(digest):
    """推到 GitHub：做一个没有历史的新提交，强推上去，分支上只有现在这一版。
    被顶掉的旧提交 GitHub 自己会清（2026-12-22 量过：强推了两千多次，仓库还是 16 MB）。"""
    (REPO / "lib.bin").unlink(missing_ok=True)   # 以前的整包，不再用
    (REPO / "ver.json").write_text(json.dumps({"v": digest, "at": int(time.time()), "s": 2}))
    (REPO / ".nojekyll").write_text("")
    try:
        commit_local(digest)
    except subprocess.CalledProcessError as e:
        # 本机这个仓库坏了（断电留下的锁文件、坏掉的对象）：它随时可以重做，删掉重来一次
        log(f"本机的仓库出错（{(e.stderr or '').strip()[:80]}），删掉重做")
        shutil.rmtree(REPO / ".git", ignore_errors=True)
        commit_local(digest)
    push_out(digest)


def commit_local(digest):
    if not (REPO / ".git").exists():
        git("init", "-q", "-b", "main")
        git("remote", "add", "origin", REMOTE)
    # 只收这几样：文件夹里就算多出别的东西（调试时留下的明文之类），也不会被传到公开仓库
    keep = ["c/*.bin", "idx.bin", "ver.json", ".nojekyll"]
    git("rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ".", *[f":(exclude){k}" for k in keep])   # 以前不小心收进去过的，拿掉
    git("add", "-A", "--", "idx.bin", "ver.json", ".nojekyll")
    if any((REPO / "c").glob("*.bin")) or git("ls-files", "--", "c").stdout.strip():
        git("add", "-A", "--", "c/*.bin")
    tree = git("write-tree").stdout.strip()
    commit = git("commit-tree", tree, "-m", f"sync {digest}").stdout.strip()
    git("update-ref", "refs/heads/main", commit)
    git("symbolic-ref", "HEAD", "refs/heads/main")


def git(*c, t=60):
    return subprocess.run([*GIT, *c], cwd=REPO, check=True, capture_output=True, text=True, env=GIT_ENV, timeout=t)


def main_due(digest):
    """网页托管（main 分支）是不是该补传了：传的不是现在这一版，而且离上次传它已经过了 MAIN_GAP"""
    try:
        d = json.loads(MAIN_STAMP.read_text("utf-8"))
    except Exception:
        return True
    return d.get("v") != digest and time.time() - d.get("at", 0) >= MAIN_GAP


def push_out(digest):
    """live 分支每次都推（手机直接读它，推完马上就有）；main 分支（网页托管）最多 MAIN_GAP 秒推一次。"""
    refs, to_main = ["refs/heads/main:refs/heads/live"], main_due(digest)
    if to_main:
        refs.append("refs/heads/main:refs/heads/main")
    git("push", "-q", "-f", "origin", *refs, t=300)
    if to_main:
        try:
            last_gc = json.loads(MAIN_STAMP.read_text("utf-8")).get("gc", 0)
        except Exception:
            last_gc = 0
        now = int(time.time())
        tidy = now - last_gc >= GC_EVERY
        exp.write_atomic(MAIN_STAMP, json.dumps({"v": digest, "at": now, "gc": now if tidy else last_gc}))
        if tidy:
            # 本机的旧版本清掉（以前没清，攒到过 6 GB）。清不成不算上传失败，下回再清
            try:
                git("reflog", "expire", "--expire=now", "--all")
                git("gc", "-q", "--prune=now", t=300)
            except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
                pass


def main(check_notes=True):
    key = get_key()
    kid = key_id(split_key(key)[1])
    (HOME / "最后一次检查.txt").write_text(time.strftime("%Y-%m-%d %H:%M:%S") + "\n", "utf-8")  # 程序还在跑的证据（成没成看 最后一次成功.txt）
    scanned = exp.scan()
    ids, aliases = exp.assign_ids(scanned)
    state = load_state() or {}      # 没有上传记录（第一次用，或者记录坏了）：全部重新加密上传
    if (state.get("@kid") or {}).get("kid", kid) != kid:
        log("密钥或盐换过了：所有章节用新的重新加密上传")
        state = {}                  # 旧的那些加密文件是用旧钥匙锁的，一个都不能沿用
    excluded = exp.excluded_keys()
    notes = pull_notes(key, check_notes)   # 要联网的事先做完，再看文件、读文件，中间不夹着等网络
    try:
        inbox = {"at": notes.get("at", 0), "handled": write_note_files(notes)}
    except Exception as e:
        inbox = {"at": notes.get("at", 0), "handled": {}}
        log_idle(f"手机笔记没能写进书的文件夹：{e}")
    books = plan(scanned, ids, state)
    digest = digest_of(books, aliases, excluded, inbox, kid)
    try:
        in_step = json.loads((REPO / "ver.json").read_text("utf-8")).get("v") == digest
    except Exception:
        in_step = False
    # in_step：本机仓库里摆着的正是这一版。上次要是做好了新的一版却没推上去，文件又改回了原样，
    # 记号对得上、仓库里却是那版没推成的：这时不能直接补推，要重做一遍
    if STAMP.exists() and STAMP.read_text().strip() == digest and in_step and "--force" not in sys.argv:
        if "--dry" not in sys.argv and (REPO / ".git").exists() and main_due(digest):
            push_out(digest)   # 内容没变，可是网页托管那边还是旧的（上次只传了 live）：补上
        log_idle("没有变化"); return False
    if "--dry" in sys.argv:
        log(f"试跑：读到 {len(books)} 本"); return False
    REPO.mkdir(parents=True, exist_ok=True)
    new_state, out, stats = build(books, key, REPO, state, aliases, excluded, inbox)
    publish(digest)
    exp.write_atomic(STATE, json.dumps(new_state, ensure_ascii=False))
    exp.write_atomic(STAMP, digest + ("?" if stats["retry"] else ""))   # 有章这次没读成：记号故意对不上，下一趟重来
    log(f"已上传 {len(out)} 本 {stats['chapters']} 章（新写 {stats['new']} 个、删掉 {stats['removed']} 个）"
        + (f"（{stats['retry']} 章正好在写、没读成，下一趟再读）" if stats["retry"] else ""))
    LAST_SAID.unlink(missing_ok=True)  # 上传之后的第一句「没有变化」还是会记一次
    return True


NET_WORDS = ("Could not resolve host", "Failed to connect", "Couldn't connect", "timed out", "Network is unreachable",
             "Connection reset", "Connection refused", "SSL", "HTTP/2 stream", "early EOF", "RPC failed", "上传超时")


def notify(text):
    """弹一条系统通知（弹不出来也不要紧，日志里照样有）。"""
    try:
        subprocess.run(["/usr/bin/osascript", "-e", f'display notification {json.dumps(text, ensure_ascii=False)} with title "书房同步"'],
                       capture_output=True, timeout=10)
    except Exception:
        pass


def note_result(err=None):
    """记下这一趟成没成。连着失败：日志里每过一小时再说一次（同一句话平时不重复写）；
    不是网络问题（登录掉了、读不了桌面，等也等不好）连着失败 10 分钟，弹一条系统通知，之后 6 小时一次。"""
    now = time.time()
    if err is None:
        FAIL_FILE.unlink(missing_ok=True)
        OK_FILE.write_text(time.strftime("%Y-%m-%d %H:%M:%S") + "\n", "utf-8")
        return
    try:
        st = json.loads(FAIL_FILE.read_text("utf-8"))
    except Exception:
        st = {}
    st.setdefault("since", now)
    mins = int((now - st["since"]) / 60)
    log_idle(err + (f"（已经连着失败 {mins // 60} 小时）" if mins >= 60 else ""))
    if not any(w in err for w in NET_WORDS) and mins >= 10 and now - st.get("told", 0) >= 6 * 3600:
        st["told"] = now
        notify(f"已经 {mins} 分钟传不上去了：{err[:70]}")
    try:
        exp.write_atomic(FAIL_FILE, json.dumps(st))
    except OSError:
        pass


def one_pass(check_notes=True):
    """跑一次同步。同一时间只让一个在跑；最多跑 15 分钟。出错只记一笔，不往外抛。
    返回 True = 传了新的，False = 没有变化，None = 出错了。"""
    signal.signal(signal.SIGALRM, lambda *a: (log("超过 15 分钟没跑完，这次先放弃，下次再试"), os._exit(1)))
    signal.alarm(15 * 60)
    try:
        HOME.mkdir(exist_ok=True)
        with open(LOCK, "w") as lk:
            fcntl.flock(lk, fcntl.LOCK_EX)
            r = bool(main(check_notes))
        note_result()
        return r
    except subprocess.TimeoutExpired as e:
        note_result(f"上传超时（{' '.join(map(str, e.cmd[-4:]))}），下次再试")
    except subprocess.CalledProcessError as e:
        note_result(f"上传失败：{(e.stderr or '').strip()[:200]}，下次再试")
    except Exception as e:
        note_result(f"同步出错：{type(e).__name__}: {e}")
    finally:
        signal.alarm(0)
    return None


def trim_log():
    """日志太长就只留最后 LOG_KEEP 行。我们自己的输出是接在文件末尾写的（>>），截短以后照样接着写。"""
    try:
        if LOG.stat().st_size <= LOG_MAX:
            return
        lines = LOG.read_text("utf-8", errors="replace").splitlines()[-LOG_KEEP:]
        exp.write_atomic(LOG, "\n".join(lines) + "\n")
    except OSError:
        pass


def restart():
    """原地重新启动（同一个进程号、输出还是接着写日志、桌面的读取权限也还在），不用等定时任务来叫。"""
    sys.stdout.flush()
    try:
        os.execv(sys.executable, [sys.executable, str(Path(__file__).resolve())])
    except OSError:
        return          # 重启不了就照老办法退出，定时任务 20 秒内会再叫起来


def reload_ready(mine, born):
    """脚本改过没有。改过的话，要等它停手 RELOAD_SETTLE 秒（分几步改的时候不会半路换上去）、
    语法也没错（换上一个跑不起来的，就什么都不同步了），才算可以换。"""
    try:
        now_m = [f.stat().st_mtime for f in mine]
        if now_m == born or time.time() - max(now_m) < RELOAD_SETTLE:
            return False
        for f in mine:
            compile(f.read_text("utf-8"), str(f), "exec")
    except (SyntaxError, ValueError) as e:
        log_idle(f"脚本改过了，可是有语法错（{type(e).__name__}：第 {getattr(e, 'lineno', '?')} 行），先照旧的跑")
        return False
    except OSError:
        return False
    return True


def quick_sig():
    """所有章节文件的名字、修改时间、大小，加上封面和不同步名单。只看文件信息，不读内容，很快。"""
    return exp.signature(exp.scan())


def watch():
    """先整套查一次，然后盯着：文件一变就传。"""
    HOME.mkdir(exist_ok=True)
    holder = open(WATCH_LOCK, "a")
    try:
        fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)   # 进程一结束（不管怎么结束的）锁就自动放开
    except OSError:
        return                        # 已经有一个在盯了
    trim_log()
    mine = [Path(__file__).resolve(), Path(__file__).resolve().parent / "导出我的书.py"]
    born = [f.stat().st_mtime for f in mine]
    start = time.time()
    try:
        sig0 = quick_sig()            # 先记下文件现在的样子再跑头一趟：跑的时候又改了的、头一趟没传成的，后面都还认得出来
    except Exception:
        sig0 = None
    r = one_pass()
    last_full = time.time()
    hold_until = last_full + GAP if r is not False else 0   # 这之前先不传：刚传过一版，或者刚出过错。空跑一趟不算
    done_sig = sig0 if r is not None else None
    seen, since = done_sig, None      # seen：上一眼看到的样子；since：从什么时候起跟上次传的不一样
    while True:
        time.sleep(POLL)
        try:
            if time.time() - start >= LIFE:
                if [f.stat().st_mtime for f in mine] == born or reload_ready(mine, born):
                    break             # 盯够了：出去原地重启（脚本改坏了的话不重启，接着用旧的）
                start = time.time()
            if reload_ready(mine, born):
                log("脚本改过了，换上新的")
                holder.close()
                return restart()      # 脚本改过了：原地换成新的
            sig = quick_sig()
        except OSError:
            continue                  # 正好有文件在搬、在改名：下一眼再看
        except Exception as e:        # 比如书的编号读不出来：记一笔，过一会儿再看，别让整个程序倒掉
            log_idle(f"检查文件时出错：{type(e).__name__}: {e}")
            time.sleep(10)
            continue
        now = time.time()
        if sig != done_sig:
            since = since or now
            still = sig == seen       # 跟上一眼一样 = 这一下改完了
            seen = sig
            if (still or now - since >= SETTLE) and now >= hold_until:
                full = now - last_full >= IDLE_EVERY
                r = one_pass(check_notes=full)
                if r is not None:
                    done_sig, since = sig, None
                if r is not False:
                    hold_until = time.time() + GAP
                if full:
                    last_full = time.time()
        else:
            seen, since = sig, None
            if now - last_full >= IDLE_EVERY:
                if one_pass() is not False:
                    hold_until = time.time() + GAP
                last_full = time.time()
    holder.close()
    restart()


if __name__ == "__main__":
    if any(a in sys.argv for a in ("--now", "--auto", "--force", "--dry", "--once")):
        sys.exit(1 if one_pass() is None else 0)
    watch()
