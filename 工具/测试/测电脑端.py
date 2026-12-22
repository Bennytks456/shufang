"""电脑端的回归测试。全在假的家目录里做，往本机的假仓库传，碰不到真的书、真的密钥和真的 GitHub。
用法：python3 测电脑端.py <工具文件夹> [--快]      （--快：跳过最后那段要等一分多钟的「原地重启」测试）"""
import importlib.util, json, os, shutil, signal, site, subprocess, sys, tempfile, threading, time
from pathlib import Path

TOOL = Path(sys.argv[1]).resolve()
FAST = "--快" in sys.argv
ROOT = Path(tempfile.mkdtemp(prefix="shufang-test-"))
home = ROOT / "home"; (home / "Desktop").mkdir(parents=True)
bare = ROOT / "remote.git"
subprocess.run(["git", "init", "-q", "--bare", str(bare)], check=True)
USER_SITE = site.getusersitepackages()            # 加密库装在真的家目录里：先记下来
os.environ["HOME"] = str(home)
os.environ["SHUFANG_REMOTE"] = str(bare)          # 就算程序自己重启，也只会往假仓库传
spec = importlib.util.spec_from_file_location("sync", TOOL / "同步.py"); s = importlib.util.module_from_spec(spec); spec.loader.exec_module(s)
exp = s.exp
assert str(s.HOME).startswith(str(ROOT)) and str(exp.DESKTOP).startswith(str(ROOT)) and s.REMOTE == str(bare), (s.HOME, s.REMOTE)
sys.argv.append("--once")

fails, total = 0, 0
def ok(name, cond, extra=None):
    global fails, total
    total += 1
    print(("✓ " if cond else "✗ ") + name + ("" if cond else f"  → {extra}"), flush=True)
    fails += 0 if cond else 1
def gitb(*a):
    return subprocess.run(["git", "--git-dir", str(bare), *a], capture_output=True, text=True).stdout.strip()
ref = lambda name: gitb("rev-parse", "-q", "--verify", "refs/heads/" + name)
tree = lambda name="live": [x for x in gitb("ls-tree", "-r", "--name-only", name).split("\n") if x]
def wait(cond, limit, step=0.3):
    t = time.time()
    while time.time() - t < limit:
        if cond():
            return round(time.time() - t, 1)
        time.sleep(step)
    return None
state = lambda: json.loads(s.STATE.read_text("utf-8"))
chap_keys = lambda st: [k for k in st if not k.startswith("@")]
def set_url(u):
    subprocess.run(["git", "remote", "set-url", "origin", u], cwd=s.REPO, check=True)
quiet = lambda *a, **k: None

vol = home / "Desktop" / "测试书" / "第一卷_开头"; vol.mkdir(parents=True)
f1 = vol / "第01章_甲.md"; f1.write_text("第一版" * 50, "utf-8")
old_name = home / "Desktop" / "旧名字" / "第一卷_x"; old_name.mkdir(parents=True)
(old_name / "第01章_乙.md").write_text("改名的书" * 50, "utf-8")

print("—— 一、书的编号文件 ——")
ok("头一次同步成功", s.one_pass() is True)
(home / "Desktop" / "旧名字").rename(home / "Desktop" / "新名字")
s.one_pass()
ids2 = json.loads(exp.IDS_FILE.read_text("utf-8"))
ok("改了书名，编号不变", "旧名字" in ids2["by_inode"].values() and "新名字" not in ids2["by_inode"].values(), ids2["by_inode"])
m1 = exp.IDS_FILE.stat().st_mtime_ns
time.sleep(0.05); f1.write_text("第二版" * 50, "utf-8")
ok("只改正文：同步成功，编号文件没变就不重写", s.one_pass() is True and exp.IDS_FILE.stat().st_mtime_ns == m1)
(vol / "第02章_新.md").write_text("新的一章" * 50, "utf-8"); s.one_pass()
ok("编号文件有变化时，上一份留作备份", exp.IDS_BAK.exists() and json.loads(exp.IDS_BAK.read_text("utf-8"))["by_inode"] == ids2["by_inode"])
good = exp.IDS_FILE.read_text("utf-8")
exp.IDS_FILE.write_text(good[: len(good) // 2], "utf-8")
got = exp.load_ids()
ok("编号文件写坏了（只剩半截）：自动用备份，改名的书还是原来的编号", "旧名字" in got["by_inode"].values(), got["by_inode"])
live0 = ref("live"); (vol / "第02章_新.md").write_text("新的一章改了" * 50, "utf-8")
ok("编号文件坏着也能同步，并把它修好", s.one_pass() is True and json.loads(exp.IDS_FILE.read_text("utf-8"))["by_inode"] == got["by_inode"] and ref("live") != live0)
exp.IDS_FILE.write_text("{坏的", "utf-8"); exp.IDS_BAK.write_text("也是坏的", "utf-8")
live0 = ref("live"); f1.write_text("第三版" * 50, "utf-8")
r = s.one_pass()
ok("两份都坏了：这次不同步、不乱编新编号、不动那两个文件", r is None and ref("live") == live0 and exp.IDS_FILE.read_text("utf-8") == "{坏的")
exp.IDS_FILE.write_text(good, "utf-8"); exp.IDS_BAK.unlink()
ok("修好以后恢复正常；没留下临时文件", s.one_pass() is True and ref("live") != live0 and not list(s.HOME.glob("*.tmp")))
d = json.loads(exp.IDS_FILE.read_text("utf-8")); d["by_inode"]["999999999"] = "搁置的旧书"; d["titles"]["搁置的旧书"] = ["第01章 开头", "第02章 二", "第03章 三", "第04章 四"]
exp.IDS_FILE.write_text(json.dumps(d, ensure_ascii=False, indent=1), "utf-8")
nb = home / "Desktop" / "新开的书" / "第一卷_x"; nb.mkdir(parents=True); (nb / "第01章_开头.md").write_text("另一个故事" * 40, "utf-8")
s.one_pass()
d = json.loads(exp.IDS_FILE.read_text("utf-8"))
ok("新书头一章碰巧跟搁置的旧书同名：还是算新书，不顶掉旧书", d["by_inode"][str((home / "Desktop" / "新开的书").stat().st_ino)] == "新开的书", d["by_inode"])
bk = home / "Desktop" / "搬回来的" / "第一卷_x"; bk.mkdir(parents=True)
for n in ("第01章_开头", "第02章_二", "第03章_三", "第04章_四"): (bk / (n + ".md")).write_text(n * 30, "utf-8")
s.one_pass()
d = json.loads(exp.IDS_FILE.read_text("utf-8"))
ok("真的是那本旧书搬回来（4 章同名）：认回原来的编号", d["by_inode"][str((home / "Desktop" / "搬回来的").stat().st_ino)] == "搁置的旧书", d["by_inode"])
shutil.rmtree(home / "Desktop" / "新开的书"); shutil.rmtree(home / "Desktop" / "搬回来的"); s.one_pass()

print("—— 二、一章读不出来、文件夹里多了东西、本机仓库坏了 ——")
bad = vol / "第04章_写一半.md"; bad.write_bytes("好的开头".encode() + b"\xe4\xb8")        # 末尾半个字：正好读到写了一半的文件
(vol / "第02章_新.md").write_text("别的章照常改" * 50, "utf-8")
live0 = ref("live"); r = s.one_pass(); st = state()
ok("新章正好写到一半（读不出来）：这章先不出现，别的章照传", r is True and ref("live") != live0 and not any("第04章" in k for k in st) and len(chap_keys(st)) == 3, list(st))
ok("记号留了尾巴，下一趟会重读", s.STAMP.read_text().endswith("?"))
bad.write_text("写完了" * 50, "utf-8")
ok("写完以后下一趟就传上去了", s.one_pass() is True and any("第04章" in k for k in state()) and not s.STAMP.read_text().endswith("?"))
k1 = next(k for k in state() if "第01章_甲" in k); e1 = state()[k1]
f1.write_bytes(("改到一半" * 40).encode() + b"\xe4")
r = s.one_pass()
ok("旧章改到一半读不出来：先沿用上次那版", r is True and state()[k1] == e1 and f"c/{e1['f']}.bin" in tree(), state()[k1])
os.utime(f1, (time.time() - 300, time.time() - 300))
r = s.one_pass()
ok("那个文件放了几分钟还是那样（不是写到一半，是编码不对）：照读得出来的传", r is True and state()[k1]["f"] != e1["f"] and not s.STAMP.read_text().endswith("?"), state()[k1])
f1.write_text("第四版" * 50, "utf-8"); s.one_pass()
(s.REPO / "明文草稿.json").write_text("{}", "utf-8"); (s.REPO / "c" / "备份.txt").write_text("x", "utf-8")
f1.write_text("第五版" * 50, "utf-8"); s.one_pass()
t = tree()
ok("仓库文件夹里多出来的东西不会被传上去", "明文草稿.json" not in t and "c/备份.txt" not in t and "idx.bin" in t and "ver.json" in t and len([x for x in t if x.startswith("c/")]) == len(chap_keys(state())), t)
ok("没留下写到一半的临时文件", not list((s.REPO / "c").glob(".*.tmp")))
(s.REPO / ".git" / "index.lock").write_text("", "utf-8")
live0 = ref("live"); f1.write_text("第六版" * 50, "utf-8")
ok("本机仓库坏了（留着一个锁文件）：自己删掉重做，照样传上去", s.one_pass() is True and ref("live") != live0 and not (s.REPO / ".git" / "index.lock").exists())

print("—— 三、密钥、盐 ——")
key_text = s.KEYFILE.read_text("utf-8"); s.KEYFILE.unlink()
live0 = ref("live"); f1.write_text("第七版" * 50, "utf-8")
ok("密钥文件不见了：停下不传，也不悄悄另造一把", s.one_pass() is None and not s.KEYFILE.exists() and ref("live") == live0)
s.KEYFILE.write_text(key_text, "utf-8")
ok("密钥放回去就好了", s.one_pass() is True and ref("live") != live0)
bins = lambda: {x for x in os.listdir(s.REPO / "c") if x.endswith(".bin")}
before = bins(); live0 = ref("live")
s.SALT2.write_bytes(os.urandom(16)); s._KEYS.clear()
r = s.one_pass(); after = bins()
ok("盐换了：所有章节用新钥匙重新加密，旧的加密文件一个不留", r is True and ref("live") != live0 and before.isdisjoint(after) and len(after) == len(before), (len(before), len(after)))
ok("再跑一趟就没有变化了", s.one_pass() is False)

print("—— 四、没推成的那一版不会被当成现在这一版补推 ——")
stray = vol / "第09章_误放.md"; stray.write_text("误放进来的" * 40, "utf-8")
set_url(str(ROOT / "不存在.git"))
calls = []; s.notify = lambda text: calls.append(text)
ok("推不上去：这一趟算失败", s.one_pass() is None and s.FAIL_FILE.exists())
stray.unlink(); set_url(str(bare)); live0 = ref("live")
s.MAIN_STAMP.write_text(json.dumps({"v": "x", "at": 0}), "utf-8")           # 让它觉得网页托管该补推了
r = s.one_pass(); n_live = len([x for x in tree() if x.startswith("c/")])
ok("文件改回原样以后：重做一遍再推，不会把那章误放的带上去", n_live == len(chap_keys(state())) and not any("第09章" in k for k in state()), (r, n_live, len(chap_keys(state()))))
ok("成功以后失败的记录清掉，记下成功的时间", not s.FAIL_FILE.exists() and s.OK_FILE.exists())
print("—— 五、连着失败会提醒 ——")
set_url(str(ROOT / "不存在.git")); f1.write_text("第八版" * 50, "utf-8")
s.one_pass()
ok("刚开始失败：不提醒", calls == [] and s.FAIL_FILE.exists(), calls)
fs = json.loads(s.FAIL_FILE.read_text("utf-8")); fs["since"] = time.time() - 11 * 60; s.FAIL_FILE.write_text(json.dumps(fs), "utf-8")
s.note_result("上传失败：fatal: unable to access 'https://github.com/x/': Could not resolve host: github.com，下次再试")
ok("连着失败 11 分钟、是网络问题：不提醒（等网络好了自己会好）", calls == [], calls)
s.note_result("上传失败：fatal: could not read Username for 'https://github.com': terminal prompts disabled，下次再试")
ok("连着失败 11 分钟、不是网络问题：弹一次通知", len(calls) == 1 and "传不上去" in calls[0], calls)
s.note_result("上传失败：fatal: could not read Username for 'https://github.com': terminal prompts disabled，下次再试")
ok("刚提醒过就不再重复", len(calls) == 1, calls)
set_url(str(bare))
ok("恢复以后照常上传", s.one_pass() is True and not s.FAIL_FILE.exists())

print("—— 六、日志太长会截短 ——")
s.LOG.write_text("".join(f"12-22 10:00:00 第 {i} 行" + "，凑字数" * 20 + "\n" for i in range(9000)), "utf-8")
big = s.LOG.stat().st_size; s.trim_log(); lines = s.LOG.read_text("utf-8").splitlines()
ok(f"日志 {big // 1000} KB 截到 {s.LOG.stat().st_size // 1000} KB，留最后 {len(lines)} 行", len(lines) == s.LOG_KEEP and lines[-1].startswith("12-22 10:00:00 第 8999 行"))
with open(s.LOG, "a") as fh: fh.write("截短以后接着写的一行\n")
ok("截短以后接着写的内容在最后", s.LOG.read_text("utf-8").splitlines()[-1] == "截短以后接着写的一行")

print("—— 七、盯着：一改就传 ——")
s.restart = lambda: None
s.POLL, s.SETTLE, s.GAP, s.IDLE_EVERY, s.MAIN_GAP, s.LIFE = 1, 4, 5, 20, 15, 34
def actor():
    try:
        time.sleep(2.5)
        l0, m0 = ref("live"), ref("main")
        f1.write_text("第九版" * 60, "utf-8")
        d = wait(lambda: ref("live") != l0, 12)
        ok(f"改了一章：{d} 秒后 live 就是新的", d is not None and d <= 9, d)
        l1 = ref("live"); (vol / "第03章_丙.md").write_text("又一章" * 40, "utf-8")
        d = wait(lambda: ref("live") != l1, 14)
        ok(f"紧接着又加一章：{d} 秒后传了（两次上传之间隔了几秒）", d is not None, d)
        d = wait(lambda: ref("main") == ref("live") and ref("main") != m0, 30, 0.5)
        ok("停笔后网页托管（main）自己补齐", d is not None)
    except Exception as e:
        ok("测试自己出错", False, repr(e))
th = threading.Thread(target=actor); th.start(); t0 = time.time(); s.watch(); th.join()
ok(f"盯了 {round(time.time() - t0)} 秒后走到「原地重启」那一步", 30 <= time.time() - t0 <= 45)

set_url(str(ROOT / "不存在.git")); f1.write_text("第十版" * 60, "utf-8"); s.LIFE = 22
def actor2():
    try:
        time.sleep(3); l0 = ref("live"); set_url(str(bare))
        d = wait(lambda: ref("live") != l0, 15)
        ok(f"刚启动时那一趟没传成：网络好了以后 {d} 秒自己补传，不用等下一次改动", d is not None, d)
    except Exception as e:
        ok("测试自己出错", False, repr(e))
th = threading.Thread(target=actor2); th.start(); s.watch(); th.join()

print("—— 八、发布 APP 时只收点了名的文件 ——")
fb = importlib.util.spec_from_file_location("fabu", TOOL / "发布.py"); fabu = importlib.util.module_from_spec(fb); fb.loader.exec_module(fabu)
rp = ROOT / "apprepo"; (rp / "工具" / "测试").mkdir(parents=True)
G = lambda *a: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *a], cwd=rp, check=True, capture_output=True, text=True).stdout
G("init", "-q")
for name in ("app.js", "index.html"): (rp / name).write_text("1", "utf-8")
G("add", "-A"); G("commit", "-q", "-m", "first")
(rp / "app.js").write_text("2", "utf-8"); (rp / "工具" / "新脚本.py").write_text("x", "utf-8"); (rp / "工具" / "测试" / "测.mjs").write_text("x", "utf-8")
for name in ("书房备份 2026-12-22.json", "library 2.json", "library.json.bak", "idx.json", "笔记.txt"): (rp / name).write_text("明文", "utf-8")
skipped = fabu.stage(root=rp)
staged = [x for x in G("diff", "--cached", "--name-only", "-z").split("\0") if x]
ok("改过的、点了名的新文件都收进去了", sorted(staged) == sorted(["app.js", "工具/新脚本.py", "工具/测试/测.mjs"]), staged)
ok("备份、明文书包这些一个都没收，并且报了出来", len(skipped) == 5 and all(x in skipped for x in ("书房备份 2026-12-22.json", "library 2.json", "idx.json")), skipped)
gi = TOOL.parent / ".gitignore"
if gi.exists():
    G("reset", "-q"); shutil.copy(gi, rp / ".gitignore")
    seen = [l[3:] for l in G("-c", "core.quotepath=off", "status", "--porcelain", "--untracked-files=all").split("\n") if l]
    ok("新的忽略名单：git 自己也只看得见点了名的文件", sorted(seen) == sorted(["app.js", ".gitignore", "工具/新脚本.py", "工具/测试/测.mjs"]), seen)

if not FAST:
    print("—— 九、真的当成程序跑：脚本改了要等停手、语法没错才换上，换的时候不退出 ——")
    run_tool = ROOT / "tool_run"; shutil.copytree(TOOL, run_tool)
    env = {**os.environ, "PYTHONPATH": USER_SITE}        # 假的家目录里没有装加密库：告诉它去真的地方找
    logf = open(ROOT / "run.log", "w")
    p = subprocess.Popen([sys.executable, str(run_tool / "同步.py")], env=env, stdout=logf, stderr=subprocess.STDOUT)
    locked = lambda: subprocess.run(["/usr/bin/lockf", "-k", "-s", "-t", "0", str(s.WATCH_LOCK), "/usr/bin/true"]).returncode != 0
    out = lambda: (ROOT / "run.log").read_text("utf-8")
    try:
        ok("跑起来以后占着锁（定时任务就不会再叫一个）", wait(locked, 15) is not None)
        time.sleep(2)
        e_py = run_tool / "导出我的书.py"; good_src = e_py.read_text("utf-8")
        e_py.write_text(good_src + "\n\ndef 坏了(:\n", "utf-8")                    # 改出一个语法错
        l0 = ref("live"); f1.write_text("第十一版" * 60, "utf-8")
        d = wait(lambda: ref("live") != l0, 20)
        ok(f"脚本正在改的时候，旧的照常干活（{d} 秒传上去）", d is not None, d)
        ok("改出语法错：等了 35 秒也不换上去，记了一笔，程序没退出", wait(lambda: "有语法错" in out(), 45) is not None and p.poll() is None and "换上新的" not in out(), out()[-300:])
        e_py.write_text(good_src + "\n# 改好了\n", "utf-8")
        d = wait(lambda: "换上新的" in out(), 50)
        ok(f"改好以后停手 30 秒才换上新的（等了 {d} 秒）", d is not None and d >= 25, d)
        ok("还是原来那个进程，重启后又占着锁", p.poll() is None and wait(locked, 8) is not None)
        time.sleep(3); l0 = ref("live"); f1.write_text("第十二版" * 60, "utf-8")
        d = wait(lambda: ref("live") != l0, 30)
        ok(f"换上新的以后照样一改就传（{d} 秒）", d is not None and d <= 12, d)
    finally:
        p.send_signal(signal.SIGTERM); p.wait(timeout=10); logf.close()
    ok("程序停掉以后锁就放开了；运行日志里没有报错", wait(lambda: not locked(), 5) is not None and "Traceback" not in out(), out()[-400:])

shutil.rmtree(ROOT, ignore_errors=True)
print(f"共 {total} 项，" + ("全部通过" if not fails else f"有 {fails} 项没过"))
sys.exit(1 if fails else 0)
