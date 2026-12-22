"""给手机端测试造几份加密数据。全在假的家目录里做，往本机的假仓库传，碰不到真的书和真的 GitHub。
用法：python3 造数据.py <工具文件夹> <APP 文件夹> <放结果的文件夹>
结果：<放结果>/web/shufang → APP；/web/shufang-data → 网页托管那一份（最旧的 A）；/web/live/<aaaa…>/ … → 各个版本；<放结果>/snap.json。"""
import importlib.util, json, os, shutil, subprocess, sys, time
from pathlib import Path

tool, app, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve()
shutil.rmtree(out, ignore_errors=True)
home = out / "home"; (home / "Desktop").mkdir(parents=True)
bare = out / "remote.git"
subprocess.run(["git", "init", "-q", "--bare", str(bare)], check=True)
os.environ["HOME"] = str(home)
os.environ["SHUFANG_REMOTE"] = str(bare)
spec = importlib.util.spec_from_file_location("sync", tool / "同步.py"); s = importlib.util.module_from_spec(spec); spec.loader.exec_module(s)
assert str(s.HOME).startswith(str(out)) and str(s.exp.DESKTOP).startswith(str(out))
s.REMOTE = str(bare)
sys.argv.append("--once")

web = out / "web"; web.mkdir()
os.symlink(app, web / "shufang")
vol = home / "Desktop" / "测试书" / "第一卷_开头"; vol.mkdir(parents=True)
vers = {}
def snap(letter):
    assert s.one_pass() is not None
    dst = web / "live" / (letter * 40)
    shutil.copytree(s.REPO, dst, ignore=shutil.ignore_patterns(".git"))
    vers[letter] = json.loads((dst / "ver.json").read_text())
    time.sleep(1.1)          # 每一版的时间戳要不一样

(vol / "第01章_甲.md").write_text("老的正文。" * 300 + "\n\n第二段", "utf-8")
snap("a")                                                   # A：1 章（当成网页托管上那份旧的）
(vol / "第01章_甲.md").write_text("新的正文。" * 300 + "\n\n第二段", "utf-8")
(vol / "第02章_乙.md").write_text("新加的一章。" * 200, "utf-8")
snap("b")                                                   # B：2 章，第 1 章改了
(vol / "第03章_丙.md").write_text("第三章。" * 200, "utf-8")
snap("c")                                                   # C：3 章
v2 = home / "Desktop" / "另一本" / "第一卷_起"; v2.mkdir(parents=True)
(v2 / "第01章_头.md").write_text("另一本的头一章。" * 100, "utf-8")
snap("d")                                                   # D：多了一本新书
(vol / "第03章_丙.md").write_text("第三章改了。" * 200, "utf-8")
snap("e")                                                   # E：第 3 章改了
(vol / "第02章_乙.md").write_text("第二章改了。" * 200, "utf-8")
snap("f")                                                   # F：第 2 章改了
shutil.copytree(web / "live" / ("a" * 40), web / "shufang-data")
(out / "snap.json").write_text(json.dumps({"key": s.get_key(), **vers}), "utf-8")
print("造好了", sorted(vers))
