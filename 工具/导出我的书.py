#!/usr/bin/env python3
"""把桌面上各本书的正文打包成 library.json，给「书房」APP 用。

规则：桌面上每个文件夹算一本书，书里的子文件夹算一卷，
卷里文件名以「第xx章」开头的 .md 算一章。书文件夹里的「封面.jpg/png」（或 cover.jpg）会当封面。以 . 开头的文件夹（如 .草稿）不读。
写在「不同步的书.txt」里的书不导出，手机上已有的会被移除。

每本书有固定编号（~/.shufang/书的编号.json），手机靠编号认书：
认的是文件夹本身，所以文件夹改名编号不变；复制搬家的，就按章节名认回原来那本。
"""
import base64, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path

DESKTOP = Path.home() / "Desktop"
OUT = Path.home() / ".shufang" / "library.json"   # 明文书包只放在家目录里，不放进公开仓库的文件夹（以前放那里，靠 .gitignore 一行挡着）
SKIP = {"Claude"}
EXCLUDE_FILE = Path(__file__).resolve().parent.parent / "不同步的书.txt"
IDS_FILE = Path.home() / ".shufang" / "书的编号.json"
IDS_BAK = Path.home() / ".shufang" / "书的编号.备份.json"   # 上一个好的版本
EXTRA_FILE = Path.home() / ".shufang" / "另外同步的文件夹.txt"


def excluded():
    """不同步的书：一行一个文件夹名，# 开头是说明"""
    if not EXCLUDE_FILE.exists():
        return []
    names = []
    for line in EXCLUDE_FILE.read_text("utf-8").splitlines():
        line = line.strip().strip("《》").strip()
        if line and not line.startswith("#"):
            names.append(line)
    return names


def is_excluded(name, ex):
    norm = lambda s: re.sub(r"[_\s]+", "", s)
    return any(norm(name) == norm(e) for e in ex)
CN = {c: i for i, c in enumerate("零一二三四五六七八九")}


def cn_num(s):
    """一二三…十几 转数字，取不到返回 99"""
    m = re.search(r"第([零一二三四五六七八九十百\d]+)[卷单部]", s)
    if not m:
        return 99
    t = m.group(1)
    if t.isdigit():
        return int(t)
    n, cur = 0, 0
    for ch in t:
        if ch == "百":
            n += (cur or 1) * 100; cur = 0
        elif ch == "十":
            n += (cur or 1) * 10; cur = 0
        else:
            cur = CN.get(ch, 0)
    return n + cur


def vol_key(d):
    name = d.name
    if name.startswith("前传") or name.startswith("序"):
        return (-1, name)
    return (cn_num(name), name)


def chap_no(p):
    m = re.match(r"第(\d+)章", p.name)
    return int(m.group(1)) if m else 0


def clean(text):
    lines = text.splitlines()
    # 去掉开头的 markdown 标题行（卷名、章名，APP 自己会显示）
    while lines and (not lines[0].strip() or lines[0].lstrip().startswith("#")
                     or re.match(r"^第\d+章", lines[0].strip())):
        lines.pop(0)
    return "\n".join(lines).strip()


def vol_title(d):
    return re.sub(r"[_\s]+", " ", d.name).strip()


def extra_folders():
    """桌面以外也要同步的书（比如整本重写后搬进「不读，保留」的旧版）：
    ~/.shufang/另外同步的文件夹.txt，一行一个文件夹的完整路径，# 开头是说明"""
    try:
        lines = EXTRA_FILE.read_text("utf-8").splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        line = line.strip()
        if line and not line.startswith("#"):
            p = Path(line).expanduser()
            if p.is_dir():
                out.append(p)
    return out


def book_dirs():
    """所有算一本书的文件夹：桌面上的，加上另外点名的"""
    ex = excluded()
    dirs = [d for d in sorted(DESKTOP.iterdir())
            if d.is_dir() and not d.name.startswith(".") and d.name not in SKIP and not is_excluded(d.name, ex)]
    names = {d.name for d in dirs}
    for d in extra_folders():
        if d.name not in names:   # 编号是按文件夹名查的，同名的只认桌面上那本
            dirs.append(d)
            names.add(d.name)
    return dirs


def scan():
    """[(书文件夹, [(卷文件夹, 章节文件), ...]), ...]"""
    out = []
    for book in book_dirs():
        files = []
        vols = [d for d in book.iterdir() if d.is_dir() and not d.name.startswith(".")]
        for vol in sorted(vols, key=vol_key):
            chs = [f for f in vol.glob("第*章*.md") if re.match(r"第\d+章", f.name)]
            # 同一个章号有两份（比如「第07章_后门.md」和「第07章_后门 2.md」，用户想两版都留着看）：两份都要，原来那份在前
            files += [(vol, f) for f in sorted(chs, key=lambda f: (chap_no(f), f.stem))]
        if files:
            out.append((book, files))
    return out


COVER_NAMES = {"封面", "cover"}
COVER_EXT = {".jpg", ".jpeg", ".png", ".heic", ".webp"}


def cover_file(book):
    for f in sorted(book.iterdir()):
        if f.is_file() and f.stem.lower() in COVER_NAMES and f.suffix.lower() in COVER_EXT:
            return f
    return None


def cover_stamp(book):
    f = cover_file(book)
    return f"{f.name}:{f.stat().st_mtime_ns}:{f.stat().st_size}" if f else ""


def cover_data(f):
    """缩到最长边 900，转成 jpg，给手机用"""
    with tempfile.TemporaryDirectory() as d:
        out = Path(d) / "c.jpg"
        subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "82", "-Z", "900", str(f), "--out", str(out)],
                       check=True, capture_output=True)
        return "data:image/jpeg;base64," + base64.b64encode(out.read_bytes()).decode()


def stamp_of(files):
    """文件名 + 修改时间 + 大小：只要有一个文件的修改时间变了，结果就变"""
    sig = []
    for _, f in files:
        st = f.stat()          # 每个文件只问一次（每 2 秒要问遍所有章）
        sig.append((str(f), st.st_mtime_ns, st.st_size))
    return hashlib.sha256(json.dumps(sig, ensure_ascii=False).encode()).hexdigest()[:16]


def chap_titles(files):
    return [re.sub(r"_", " ", f.stem, count=1).replace("_", " ") for _, f in files]


def write_atomic(path, text):
    """先写到旁边的临时文件再换名：写到一半被打断（断电、被杀掉），原来的文件还是好的。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, "utf-8")
    os.replace(tmp, path)


def load_ids():
    """读书的编号。文件在、却读不出来，就用备份；备份也不行就报错停下。
    绝不能当成「还没有编号」重新编：改过名的书会变成另一本书，手机上的进度、笔记就都对不上了。"""
    d, found = None, False
    for f in (IDS_FILE, IDS_BAK):
        try:
            text = f.read_text("utf-8")
        except FileNotFoundError:
            continue
        except OSError:
            found = True
            continue
        found = True
        try:
            d = json.loads(text)
        except ValueError:
            d = None
        if isinstance(d, dict) and isinstance(d.get("by_inode", {}), dict):
            break
        d = None
    if d is None:
        if found:
            raise RuntimeError("书的编号读不出来（~/.shufang/书的编号.json 和备份都坏了），这次不同步")
        d = {}      # 两个文件都没有：头一次用
    for k in ("by_inode", "titles", "aliases"):
        d.setdefault(k, {})
    return d


def assign_ids(scanned):
    """给每本书一个固定编号，返回 {文件夹名: 编号} 和改名记录 {旧时用过的名字: 编号}"""
    d = load_ids()
    here = {str(b.stat().st_ino): b for b, _ in scanned}
    ids, taken, pending = {}, set(), []
    for b, files in scanned:
        ino = str(b.stat().st_ino)
        if ino in d["by_inode"]:
            ids[b.name] = d["by_inode"][ino]
            taken.add(ids[b.name])
        else:
            pending.append((b, files, ino))
    # 编号还在、文件夹却不见了的书：可能是复制到新文件夹再删掉旧的
    orphans = {i for ino, i in d["by_inode"].items() if ino not in here and i not in taken}
    for b, files, ino in pending:
        mine = set(chap_titles(files))
        best, score = None, 0.0
        for i in orphans:
            old = set(d["titles"].get(i, []))
            if old and mine and len(old & mine) >= 3:
                s = len(old & mine) / min(len(old), len(mine))
                if s > score:
                    best, score = i, s
        if best is not None and score >= 0.6:
            i = best
            orphans.discard(i)
        else:
            i, n = b.name, 2
            while i in taken:
                i, n = f"{b.name}#{n}", n + 1
        d["by_inode"][ino] = i
        ids[b.name] = i
        taken.add(i)
    for ino in [ino for ino, i in d["by_inode"].items() if ino not in here and i in taken]:
        del d["by_inode"][ino]  # 旧文件夹的编号已经交给新文件夹了
    for b, files in scanned:
        d["titles"][ids[b.name]] = chap_titles(files)[:500]
    text = json.dumps(d, ensure_ascii=False, indent=1)
    try:
        old = IDS_FILE.read_text("utf-8")
    except OSError:
        old = None
    if old != text:                 # 没变就不写（以前每 20 秒重写一次）
        if old is not None:
            try:
                json.loads(old)     # 原来那份是好的才留作备份
                shutil.copyfile(IDS_FILE, IDS_BAK)
            except (ValueError, OSError):
                pass
        write_atomic(IDS_FILE, text)
    return ids, d["aliases"]


def excluded_keys():
    """桌面上被设为不同步的书的编号（手机靠这个把它们从书架移除）"""
    ex, by_inode = excluded(), load_ids()["by_inode"]
    return sorted(by_inode.get(str(d.stat().st_ino), d.name)
                  for d in DESKTOP.iterdir() if d.is_dir() and is_excluded(d.name, ex))


def signature(scanned=None):
    parts = [stamp_of(fs) + cover_stamp(b) for b, fs in (scanned or scan())] + ["不同步:" + "|".join(excluded_keys())]
    return hashlib.sha256("".join(parts).encode()).hexdigest()[:16]


def collect(verbose=False, scanned=None):
    books = []
    scanned = scanned or scan()
    ids, aliases = assign_ids(scanned)
    for book, files in scanned:
        chapters = []
        for vol, f in files:
            title = re.sub(r"_", " ", f.stem, count=1).replace("_", " ")
            chapters.append({"t": title, "v": vol_title(vol), "x": clean(f.read_text("utf-8"))})
        # 指纹：修改时间 + 内容，任何一个变了手机都会更新这本书
        h = hashlib.sha256((stamp_of(files) + cover_stamp(book) + json.dumps(chapters, ensure_ascii=False)).encode()).hexdigest()[:16]
        entry = {"key": ids[book.name], "title": book.name.replace("_", " "), "h": h, "chapters": chapters}
        cf = cover_file(book)
        if cf:
            try:
                entry["cover"] = cover_data(cf)
            except Exception as e:
                print("封面转换失败：", cf, e)
        books.append(entry)
        if verbose:
            print(f"  《{book.name}》 {len(chapters)} 章")
    return {"format": "shufang", "exportedAt": int(time.time()), "books": books, "excluded": excluded_keys(), "aliases": aliases}


def main():
    lib = collect(True)
    books = lib["books"]
    OUT.write_text(json.dumps(lib, ensure_ascii=False), "utf-8")
    print(f"共 {len(books)} 本，已写到 {OUT}（{OUT.stat().st_size // 1024} KB）")


if __name__ == "__main__":
    sys.exit(main())
