// 用真的数据走一遍「手机从现在线上的版本升到新版本」：先用旧版把全部书同步下来、读一读，再换成新版，看书还在不在、进度对不对、有没有报错。
// 用法：node 测真数据升级.mjs <旧版 APP 文件夹> <新版 APP 文件夹>
// 密钥只在这台电脑上从文件读进临时浏览器，不打印；跑完把临时数据删掉。不带令牌，不会往 GitHub 写任何东西。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { resolve } from 'node:path';
const OLD = resolve(process.argv[2]), NEW = resolve(process.argv[3]);
const key = readFileSync(homedir() + '/.shufang/密钥.txt', 'utf8').trim();
const DIR = mkdtempSync(tmpdir() + '/shufang-up-');
mkdirSync(DIR + '/web'); symlinkSync(OLD, DIR + '/web/old'); symlinkSync(NEW, DIR + '/web/new');
const PORT = 9771 + Math.floor(Math.random() * 100), WEB = 8771 + Math.floor(Math.random() * 100);
const kids = [];
const sp = (cmd, args, opt = {}) => { const k = spawn(cmd, args, { detached: true, stdio: 'ignore', ...opt }); kids.push(k); return k; };
sp('python3', ['-m', 'http.server', String(WEB), '--bind', '127.0.0.1'], { cwd: DIR + '/web' });
sp('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${DIR}/profile`, '--no-first-run', '--window-size=390,800', 'about:blank']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = async (code) => { for (const k of kids) { try { process.kill(-k.pid); } catch (e) {} } await sleep(800); rmSync(DIR, { recursive: true, force: true }); process.exit(code); };
const problems = [];
let fails = 0, total = 0;
const ok = (name, cond, extra) => { total++; console.log((cond ? '✓ ' : '✗ ') + name + (cond ? '' : '  → ' + JSON.stringify(extra))); if (!cond) fails++; };
try {
  let tabs;
  for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch (e) { await sleep(200); } }
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let seq = 0; const wait = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); return; }
    if (d.method === 'Runtime.exceptionThrown') problems.push('页面出错：' + String(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 300));
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') problems.push('控制台报错：' + d.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
  };
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (body) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails).slice(0, 800));
    return r.result.result.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  const NAP = `window.nap = (ms) => new Promise((r) => setTimeout(r, ms));`;
  const shelf = `Object.fromEntries([...document.querySelectorAll('#books .book')].map((b) => [b.querySelector('.name').textContent, b.querySelector('.prog').textContent]))`;

  // —— 旧版：同步全部书，读一读 ——
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB}/old/index.html` }); await sleep(2500);
  const v0 = await ev('return VERSION');
  let t = Date.now();
  await ev(NAP + `LS.set('syncKey', ${JSON.stringify(key)}); await cloudSync(true, false); document.body.classList.remove('pick-open');
    LS.set('syncChoice', Object.fromEntries(LS.get('cloudBooks', []).map((b) => [b.key, true]))); LS.set('cloudVer', ''); LS.set('cloudAt', 0); await cloudSync(true, false);`);
  console.log(`旧版 V${v0}：从零同步全部书用了 ${((Date.now() - t) / 1000).toFixed(1)} 秒`);
  const before = await ev(`const bs = (await DB.all('books')).sort((a, b) => b.count - a.count); const big = bs[0], second = bs[1];
    // 最大的那本：读到第 10 章中间，前 9 章算读完，加一个书签、一条笔记
    await openBook(big.id); await nap(300); for (let i = 0; i < 9; i++) { R.moved = true; recordPos(i, 1); }
    goChapter(9, 0); await nap(300); R.moved = true; scroller.scrollTop = Math.round(scroller.scrollHeight * 0.4); await nap(500); addMark(); await nap(100);
    const c = (await DB.get('content', big.id)).chapters[9];
    LS.set('notes:' + big.id, [{ t: c.t, q: c.x.split('\\n').find((l) => l.trim().length > 10).trim().slice(0, 50), k: 0, s: '', n: '测试用的笔记', at: Date.now() }]);
    await nap(3800); const top = (() => { const top = scroller.getBoundingClientRect().top; for (const p of document.querySelectorAll('#content p')) { if (p.getBoundingClientRect().bottom > top + 1) return p.textContent.slice(0, 30); } return ''; })(); closeBook(); await nap(400);   // 等「已加书签」的提示消失再量；量的是屏幕最上面那一段
    // 第二大的：读完前 3 章
    await openBook(second.id); await nap(300); for (let i = 0; i < 3; i++) { R.moved = true; recordPos(i, 1); } goChapter(3, 0); await nap(300); closeBook(); await nap(400);
    await renderShelf();
    return { big: { id: big.id, title: big.title, count: big.count }, second: { id: second.id, title: second.title }, shelf: ${shelf}, prog: LS.get('prog:' + big.id), top, n: bs.length, tl: bs.filter((b) => b.tl).length };`);
  console.log(`旧版书架：`, JSON.stringify(before.shelf));
  ok(`旧版存的书都没有章名单（确认是在模拟升级）`, before.tl === 0 && before.n >= 6, before);

  // —— 换成新版 ——
  t = Date.now();
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB}/new/index.html` }); await sleep(3500);
  const v1 = await ev('return VERSION');
  const after = await ev(NAP + `await nap(800); document.body.classList.remove('pick-open'); await renderShelf();
    const bs = await DB.all('books');
    return { n: bs.length, tl: bs.filter((b) => Array.isArray(b.tl) && b.tl.length === b.count).length, shelf: ${shelf}, prog: LS.get('prog:' + ${JSON.stringify(before.big.id)}), bar: $('#tokBar').hidden, recent: $('#recent').textContent };`);
  console.log(`新版 V${v1}：启动后书架：`, JSON.stringify(after.shelf));
  ok('换成新版：书一本没少，每本都补上了章名单', after.n === before.n && after.tl === after.n, after);
  ok('书架上每本书的「几章未读」跟升级前一样', JSON.stringify(after.shelf) === JSON.stringify(before.shelf), [before.shelf, after.shelf]);
  ok('阅读进度原样还在；没有令牌所以不显示令牌提醒', after.prog && after.prog.c === 9 && after.prog.t === before.prog.t && Math.abs(after.prog.r - before.prog.r) < 0.01 && after.bar === true, after.prog);
  const rd = await ev(`await openBook(${JSON.stringify(before.big.id)}); await nap(500);
    const o = { c: R.c, top: (() => { const top = scroller.getBoundingClientRect().top; for (const p of document.querySelectorAll('#content p')) { if (p.getBoundingClientRect().bottom > top + 1) return p.textContent.slice(0, 30); } return ''; })(), n: R.chapters.length, info: $('#infoPct').textContent };
    openToc(); await nap(100); tocTab = 'marks'; renderTocTab(); const marks = document.querySelectorAll('#tocList li.item').length;
    tocTab = 'notes'; renderTocTab(); const notes = document.querySelectorAll('#tocList li.item').length;
    tocTab = 'find'; runFind('的时候'); await nap(50); const hits = document.querySelectorAll('#tocList li').length;
    closeToc(); const noted = document.querySelectorAll('#content p.noted').length;
    goChapter(R.chapters.length - 1, 0); await nap(300); const last = $('#content').textContent.length;
    closeBook(); await nap(300); return { ...o, marks, notes, hits, noted, last };`);
  ok('打开最大的那本：回到第 10 章原来读到的那一段', rd.c === 9 && rd.top === before.top && rd.n === before.big.count, [rd, before.top]);
  ok('书签、笔记、搜索、翻到最后一章都正常', rd.marks === 1 && rd.notes === 1 && rd.hits > 5 && rd.noted >= 1 && rd.last > 500, rd);
  t = Date.now();
  const sy = await ev(`$('#toast').textContent = ''; await cloudSync(true, false); document.body.classList.remove('pick-open'); await nap(200); await renderShelf();
    return { toast: $('#toast').textContent, n: (await DB.all('books')).length, btn: $('#btnSync').textContent, ver: LS.get('cloudVer') };`);
  ok(`新版手动同步正常（${Date.now() - t} 毫秒，提示「${sy.toast}」）`, sy.n === before.n && sy.btn === '同步' && !sy.toast.includes('失败') && !!sy.ver, sy);
  const io = await ev(`let reads = 0, writes = 0; const g0 = DB.get, p0 = DB.putAll, q0 = DB.put;
    DB.get = (s, k) => { if (s === 'content') reads++; return g0(s, k); }; DB.putAll = (p) => { if (p.some((x) => x[0] === 'content')) writes++; return p0(p); };
    LS.set('cloudVer', ''); LS.set('cloudAt', 0); await cloudSync(true, false); document.body.classList.remove('pick-open');
    DB.get = g0; DB.putAll = p0; return { reads, writes };`);
  ok('把整个目录重新对一遍、内容其实没变：一本书的正文都不用重读、重写', io.writes === 0, io);
  const est = await ev(`return navigator.storage.estimate().then((e) => Math.round(e.usage / 1e6));`);
  console.log('全部书占的存储：约', est, 'MB');
} catch (err) { problems.push('测试脚本出错：' + err.message); }
if (problems.length) { console.log(`冒出来 ${problems.length} 处报错：\n  ` + problems.join('\n  ')); fails++; }
console.log(fails ? `共 ${total} 项，有 ${fails} 项没过` : `共 ${total} 项，全部通过，页面没有报错`);
await done(fails ? 1 : 0);
