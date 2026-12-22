// 离线缓存的测试：连着发三版，然后断网打开，拿到的必须是最后那一版；网上给 404 时用存着的。
// 用法：node 测离线缓存.mjs <APP 文件夹> [要用的 sw.js]      （第二个参数给旧的 sw.js，可以对照看出旧毛病）
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, renameSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
const APP = process.argv[2], SW = process.argv[3];
const DIR = mkdtempSync(tmpdir() + '/shufang-sw-'), ROOT = DIR + '/web/shufang';
cpSync(APP, ROOT, { recursive: true, filter: (s) => !s.includes('/.git') && !s.includes('/工具') && !s.endsWith('library.json') });
if (SW) copyFileSync(SW, ROOT + '/sw.js');
const PORT = 9571 + Math.floor(Math.random() * 200), WEB = 8571 + Math.floor(Math.random() * 200);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server = null;
const serve = () => { server = spawn('python3', ['-m', 'http.server', String(WEB), '--bind', '127.0.0.1'], { cwd: DIR + '/web', detached: true, stdio: 'ignore' }); };
const unserve = async () => { try { process.kill(-server.pid); } catch (e) {} server = null; await sleep(600); };
const setVer = (v) => {
  writeFileSync(ROOT + '/app.js', readFileSync(ROOT + '/app.js', 'utf8').replace(/const VERSION = '[\d.]+'/, `const VERSION = '${v}'`));
  writeFileSync(ROOT + '/index.html', readFileSync(ROOT + '/index.html', 'utf8').replace(/\?v=[\d.]+/g, '?v=' + v));
  writeFileSync(ROOT + '/version.json', JSON.stringify({ v, note: '', at: 1 }));
};
serve();
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${DIR}/profile`, '--no-first-run', '--window-size=390,800', 'about:blank'], { detached: true, stdio: 'ignore' });
const done = async (code) => { try { process.kill(-chrome.pid); } catch (e) {} if (server) await unserve(); await sleep(400); rmSync(DIR, { recursive: true, force: true }); process.exit(code); };
let fails = 0, total = 0;
const ok = (name, cond, extra) => { total++; console.log((cond ? '✓ ' : '✗ ') + name + (cond ? '' : '  → ' + JSON.stringify(extra))); if (!cond) fails++; };
try {
  let tabs;
  for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch (e) { await sleep(200); } }
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let seq = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (body) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails).slice(0, 300) };
    return r.result.result.value;
  };
  await send('Page.enable');
  const URL0 = `http://127.0.0.1:${WEB}/shufang/index.html`;
  const open = async (ms = 2200) => { await send('Page.navigate', { url: URL0 }); await sleep(ms); };
  const ver = () => ev(`return typeof VERSION === 'string' ? VERSION : '没载入'`);
  const keys = () => ev(`const c = await caches.open('shufang-shell'); return (await c.keys()).map((r) => r.url.replace(location.origin + '/shufang/', ''));`);

  setVer('1.0.0'); await open(); await ev(`await navigator.serviceWorker.ready`); await open();   // 第二次打开时已经归离线缓存管了
  ok('第一版装好', (await ver()) === '1.0.0', await ver());
  setVer('2.0.0'); await open(); await open();
  ok('发第二版：联网打开就是第二版', (await ver()) === '2.0.0', await ver());
  setVer('3.0.0'); await open(); await open();
  ok('发第三版：联网打开就是第三版', (await ver()) === '3.0.0', await ver());
  const k = await keys();
  const apps = k.filter((u) => u.startsWith('app.js'));
  ok('缓存里 app.js 只留一份（最新的）', apps.length === 1 && apps[0] === 'app.js?v=3.0.0', apps);
  await unserve();
  await open(2500);
  const off = await ver();
  ok('断网打开：用的是第三版（最新那一版），不是早先存的旧版', off === '3.0.0', off);
  // 网通了，可是托管出毛病：app.js 给 404
  renameSync(ROOT + '/app.js', ROOT + '/app.js.off'); serve(); await sleep(700);
  await open(2500);
  ok('网上的 app.js 给的是 404：照用存着的那一份，APP 打得开', (await ver()) === '3.0.0', await ver());
  renameSync(ROOT + '/app.js.off', ROOT + '/app.js');
  setVer('4.0.0'); await open(); await open();
  ok('托管恢复、发第四版：联网打开就换成第四版', (await ver()) === '4.0.0', await ver());
  if (process.argv[4] === '升级') {
    // 手机上现在装的是旧脚本、缓存里已经存了好几份：换上新脚本以后要能自己理干净
    copyFileSync(APP + '/sw.js', ROOT + '/sw.js'); setVer('5.0.0'); await open(3000); await open(3000);
    ok('旧脚本换成新脚本、发第五版：联网打开是第五版', (await ver()) === '5.0.0', await ver());
    const k5 = (await keys()).filter((u) => u.startsWith('app.js'));
    ok('以前存下的好几份 app.js 清得只剩一份', k5.length === 1, k5);
    await unserve(); await open(2500);
    ok('这时断网打开：是第五版', (await ver()) === '5.0.0', await ver());
  }
} catch (err) { console.log('测试脚本出错：', err.message); fails++; }
console.log(fails ? `共 ${total} 项，有 ${fails} 项没过` : `共 ${total} 项，全部通过`);
await done(fails ? 1 : 0);
