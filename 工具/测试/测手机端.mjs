// 手机端的回归测试：在电脑上的无界面浏览器里，用假的 GitHub 把同步的各种情况跑一遍。
// 用法：node 测手机端.mjs <造数据.py 放结果的文件夹>     （先跑 造数据.py）
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
const DIR = process.argv[2];
const snap = JSON.parse(readFileSync(DIR + '/snap.json', 'utf8'));
const PORT = 9371 + Math.floor(Math.random() * 200), WEB = 8871 + Math.floor(Math.random() * 200), PROFILE = DIR + '/profile';
rmSync(PROFILE, { recursive: true, force: true });
const kids = [];
const sp = (cmd, args, opt = {}) => { const k = spawn(cmd, args, { detached: true, stdio: 'ignore', ...opt }); kids.push(k); return k; };
sp('python3', ['-m', 'http.server', String(WEB), '--bind', '127.0.0.1'], { cwd: DIR + '/web' });
sp('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--window-size=390,800', 'about:blank']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = async (code) => { for (const k of kids) { try { process.kill(-k.pid); } catch (e) {} } await sleep(500); rmSync(PROFILE, { recursive: true, force: true }); process.exit(code); };
let fails = 0, total = 0;
const ok = (name, cond, extra) => { total++; console.log((cond ? '✓ ' : '✗ ') + name + (cond ? '' : '  → ' + JSON.stringify(extra))); if (!cond) fails++; };
const S = (c) => c.repeat(40);
const pageErrors = [];
try {
  let tabs;
  for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch (e) { await sleep(200); } }
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let seq = 0; const wait = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); return; }
    if (d.method === 'Runtime.exceptionThrown') pageErrors.push(String(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 300));
  };
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (body) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails).slice(0, 800));
    return r.result.result.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  // 假的 GitHub。可以拨的开关都挂在 window.__g 上
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__g = { sha: '${S('b')}', api: 200, auth: 200, apiHeaders: {}, rawFail: false, verFailOnce: false, delay: 0, notesGet: 404, notesPut: 201, calls: { api: 0, auth: 0, raw: 0, pages: 0, put: 0 } };
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, opt = {}) => {
      const url = String(input && input.url ? input.url : input), g = window.__g;
      const authed = !!(opt.headers && opt.headers.Authorization);
      if (url.startsWith('https://api.github.com/') && url.endsWith('/git/ref/heads/live')) {
        g.calls.api++; if (authed) g.calls.auth++;
        const st = authed ? g.auth : g.api;
        if (st !== 200) return Promise.resolve(new Response('{"message":"no"}', { status: st, headers: g.apiHeaders }));
        return Promise.resolve(new Response(JSON.stringify({ ref: 'refs/heads/live', object: { sha: g.sha, type: 'commit' } }), { status: 200 }));
      }
      if (url.startsWith('https://api.github.com/') && url.includes('/contents/notes.bin')) {
        if ((opt.method || 'GET') === 'PUT') { g.calls.put++; return Promise.resolve(new Response('{}', { status: g.notesPut })); }
        return Promise.resolve(new Response(g.notesGet === 200 ? '{"sha":"abc"}' : '{}', { status: g.notesGet }));
      }
      if (url.startsWith('https://api.github.com/') && url.endsWith('/branches/inbox')) return Promise.resolve(new Response('{}', { status: g.auth }));
      if (url.startsWith('https://api.github.com/')) return Promise.resolve(new Response('{}', { status: 404 }));
      const m = url.match(/^https:\\/\\/raw\\.githubusercontent\\.com\\/[^/]+\\/[^/]+\\/([0-9a-f]{40})\\/(.*)$/);
      if (m) {
        g.calls.raw++;
        if (g.rawFail && m[2].startsWith('c/')) return Promise.reject(new TypeError('断了'));
        if (g.verFailOnce && m[2] === 'ver.json') { g.verFailOnce = false; return Promise.resolve(new Response('404: Not Found', { status: 404 })); }
        const go = () => realFetch('/live/' + m[1] + '/' + m[2], { cache: 'no-store' });
        return g.delay ? new Promise((r) => setTimeout(r, g.delay)).then(go) : go();
      }
      if (url.includes('/shufang-data/')) g.calls.pages++;
      return realFetch(input, opt);
    };` });
  const HELPERS = `
    window.nap = (ms) => new Promise((r) => setTimeout(r, ms));
    window.book = async (k = '测试书') => { const b = await DB.get('books', 'pc:' + k), c = await DB.get('content', 'pc:' + k); return b ? { n: b.count, t: c.chapters.map((x) => x.t), x: c.chapters[0].x.slice(0, 4), ver: LS.get('cloudVer'), at: LS.get('cloudAt', 0) } : null; };
    window.reset = () => { Object.keys(__g.calls).forEach((k) => (__g.calls[k] = 0)); $('#toast').textContent = ''; };
    window.wipe = async () => { await DB.del('books', 'pc:测试书'); await DB.del('content', 'pc:测试书'); LS.set('cloudVer', ''); LS.set('cloudAt', 0); };
    window.due = () => LS.set('lastAutoSync', Date.now() - 51000);
    window.calls = () => ({ ...__g.calls });
    window.mk = (n, pre) => Array.from({ length: n }, (_, i) => ({ t: '第' + String(i + 1).padStart(2, '0') + '章 ' + pre + (i + 1), v: '第一卷', x: (pre + '正文' + (i + 1) + '。').repeat(400) + '\\n\\n' + '第二段' + pre + i }));
    window.snapOf = (id) => ({ prog: LS.get('prog:' + id, null), pos: LS.get('pos:' + id, null), marks: LS.get('marks:' + id, null), notes: LS.get('notes:' + id, null) });`;
  // 每一组测试都从一台「新手机」开始
  const fresh = async (withKey = true) => {
    await send('Page.navigate', { url: `http://127.0.0.1:${WEB}/shufang/index.html` });
    await sleep(900);
    await ev(`localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('shufang'); q.onsuccess = q.onerror = q.onblocked = r; });`);
    await send('Page.navigate', { url: `http://127.0.0.1:${WEB}/shufang/index.html?t=${Date.now()}` });
    await sleep(1800);
    await ev(HELPERS + (withKey ? `LS.set('syncKey', ${JSON.stringify(snap.key)}); LS.set('syncChoice', { '测试书': true });` : ''));
  };
  let r;

  console.log('—— 一、快的路和慢的路 ——');
  await fresh();
  console.log('   APP 版本', await ev('return VERSION'));
  r = await ev(`reset(); await cloudSync(true); return { b: await book(), calls: calls() };`);
  ok('走快的路，拿到新的那一版（2 章、新的正文）', r.b && r.b.n === 2 && r.b.x === '新的正文' && r.b.ver === snap.b.v && r.b.at === snap.b.at, r);
  ok('没有去碰网页托管', r.calls.api === 1 && r.calls.raw >= 3 && r.calls.pages === 0, r.calls);
  r = await ev(`reset(); __g.sha = '${S('c')}'; await cloudSync(true); return { b: await book(), calls: calls() };`);
  ok('电脑再传一版，手机一同步就是 3 章，只下载新加的那一章', r.b.n === 3 && r.b.ver === snap.c.v && r.calls.raw === 3, r);
  r = await ev(`reset(); await cloudSync(true); return { calls: calls(), toast: $('#toast').textContent };`);
  ok('没有新的：提示「书都是最新的」，不下载', r.toast.includes('书都是最新的') && r.calls.raw === 1, r);
  r = await ev(`reset(); __g.api = 403; await cloudSync(true); const o = { b: await book(), calls: calls(), toast: $('#toast').textContent }; __g.api = 200; localStorage.removeItem('liveSkipUntil'); return o;`);
  ok('问不到就走网页托管；那边比手机旧，手机上的 3 章不动；提示照实说「可能晚几分钟」而不是「都是最新的」', r.b.n === 3 && r.b.ver === snap.c.v && r.calls.pages >= 1 && r.toast.includes('晚几分钟') && !r.toast.includes('都是最新'), r);
  r = await ev(`await wipe(); reset(); __g.api = 403; await cloudSync(true); const o = { b: await book() }; __g.api = 200; localStorage.removeItem('liveSkipUntil'); return o;`);
  ok('新手机、只有网页托管：拿到那边的 1 章', r.b && r.b.n === 1 && r.b.x === '老的正文' && r.b.ver === snap.a.v, r);
  r = await ev(`reset(); await cloudSync(true); return { b: await book() };`);
  ok('快的路通了：升到 3 章', r.b.n === 3 && r.b.x === '新的正文', r);
  r = await ev(`await wipe(); reset(); __g.rawFail = true; await cloudSync(true); const o = { b: await book(), toast: $('#toast').textContent }; __g.rawFail = false; return o;`);
  ok('快的路半路断了：改走网页托管，拿到 1 章，没有报「同步失败」', r.b && r.b.n === 1 && !r.toast.includes('失败'), r);
  r = await ev(`await wipe(); LS.set('syncKey', 'AAAA-BBBB-CCCC-DDDD-EEEE'); reset(); await cloudSync(true); const o = { b: await book(), toast: $('#toast').textContent }; LS.set('syncKey', ${JSON.stringify(snap.key)}); return o;`);
  ok('密钥不对：提示密钥不对', r.toast.includes('密钥不对') && r.b === null, r);
  r = await ev(`await wipe(); reset(); __g.sha = '${S('c')}'; __g.verFailOnce = true; await cloudSync(true); return { b: await book(), calls: calls() };`);
  ok('刚传上去的那一版头一下没拿到：等一下再试，还是走快的路', r.b && r.b.n === 3 && r.calls.pages === 0, r);
  r = await ev(`reset(); __g.sha = '${S('e')}'; let n = 0; const g0 = DB.get; DB.get = (s, k) => { if (s === 'content') n++; return g0(s, k); }; await cloudSync(true); DB.get = g0; return { n, b: await book() };`);
  ok('同步一本改过的书，旧正文只从手机里读一次', r.n === 1 && r.b.ver === snap.e.v, r);

  console.log('—— 二、每分钟自动看一次 ——');
  await fresh();
  r = await ev(`reset(); due(); await cloudSync(false); const first = calls(); await cloudSync(false); const second = calls(); due(); await cloudSync(false); return { first, second, third: calls(), b: await book(), ms: AUTO_SYNC_MS };`);
  ok('到点了自动看一次，拿到 2 章；间隔不到一分钟', r.first.api === 1 && r.b && r.b.n === 2 && r.ms <= 60000, r);
  ok('没到点不重复看；过了 50 秒又看一次', r.second.api === 1 && r.third.api === 2, r);
  r = await ev(`reset(); due(); const seen = []; const mo = new MutationObserver(() => seen.push($('#btnSync').textContent)); mo.observe($('#btnSync'), { childList: true, characterData: true, subtree: true });
    await cloudSync(false); await nap(50); mo.disconnect(); return { seen, toast: $('#toast').textContent };`);
  ok('没有新的：按钮没有闪「同步中」，也不弹提示', !r.seen.some((t) => t.includes('同步中')) && r.toast === '', r);
  r = await ev(`await openBook('pc:测试书'); await nap(300); R.moved = true; scroller.scrollTop = 400; await nap(300);
    const el = secs()[0]; el.__mark = 1; const top = scroller.scrollTop;
    reset(); __g.sha = '${S('c')}'; due(); await cloudSync(false); await nap(300);
    return { sameNode: secs()[0] === el && secs()[0].__mark === 1, top, now: scroller.scrollTop, n: R.chapters.length, info: $('#infoPct').textContent, toast: $('#toast').textContent };`);
  ok('看书时别的章有变化：屏幕上的章不重画，位置没动', r.sameNode && r.now === r.top && r.top > 100, r);
  ok('章数更新成 3 章，并提示 +1 章', r.n === 3 && r.info.startsWith('1/3') && r.toast.includes('+1 章'), r);
  r = await ev(`reset(); __g.sha = '${S('d')}'; due(); await cloudSync(false); await nap(200); const whileReading = document.body.classList.contains('pick-open');
    closeBook(); await nap(400); const onShelf = document.body.classList.contains('pick-open'); $('#pickLater').click(); await nap(100);
    return { whileReading, onShelf, closed: !document.body.classList.contains('pick-open') };`);
  ok('新书：看书时不打断，回到书架弹出「同步哪些书」', !r.whileReading && r.onShelf && r.closed, r);
  r = await ev(`reset(); __g.sha = '${S('e')}'; due(); await cloudSync(false); await nap(300); return { auto: document.body.classList.contains('pick-open'), toast: $('#toast').textContent };`);
  ok('点过「以后再说」：自动同步不再弹窗；在书架上有改动照样提示', !r.auto && r.toast.includes('有改动'), r);
  r = await ev(`reset(); __g.sha = '${S('f')}'; await cloudSync(true); await nap(300); const o = document.body.classList.contains('pick-open'); $('#pickLater').click(); return { manual: o };`);
  ok('手动点同步：还是会问', r.manual, r);
  r = await ev(`LS.set('cloudVer', ''); LS.set('cloudAt', 0); __g.sha = '${S('d')}'; await cloudSync(true, false); await nap(200);
    await openBook('pc:测试书'); await nap(300); goChapter(2); await nap(300);
    const before = $('#content').textContent.includes('第三章改了');
    reset(); LS.set('cloudAt', 0); __g.sha = '${S('e')}'; due(); await cloudSync(false); await nap(400);
    const o = { before, after: $('#content').textContent.includes('第三章改了'), c: R.c, toast: $('#toast').textContent }; closeBook(); await nap(200); return o;`);
  ok('正在看的章被改了：换成新的正文；看书时自动来的「有改动」不弹提示', r.before === false && r.after === true && r.c === 2 && !r.toast.includes('有改动'), r);
  r = await ev(`LS.set('cloudVer', ''); LS.set('cloudAt', 0); __g.sha = '${S('b')}'; await cloudSync(true, false); await nap(200);
    await openBook('pc:测试书'); await nap(300); goChapter(1); await nap(300);
    const had = !!document.querySelector('#content .endNext');
    reset(); LS.set('cloudAt', 0); __g.sha = '${S('c')}'; due(); await cloudSync(false); await nap(400);
    const o = { had, has: !!document.querySelector('#content .endNext'), n: R.chapters.length, c: R.c }; closeBook(); await nap(200); return o;`);
  ok('看着最后一章时来了新章：章末出现「下一章」', !r.had && r.has && r.n === 3 && r.c === 1, r);

  console.log('—— 三、被限流、令牌失效 ——');
  await fresh();
  r = await ev(`reset(); __g.api = 403; due(); await cloudSync(false); const a = calls(); const skip = LS.get('liveSkipUntil', 0) - Date.now(); due(); await cloudSync(false); const b = calls(); await cloudSync(true); const c = calls();
    __g.api = 200; localStorage.removeItem('liveSkipUntil'); return { a, b, c, skip };`);
  ok('被限流后：自动同步歇 10 分钟、直接走网页托管；手动点同步照样去问', r.a.api === 1 && r.b.api === 1 && r.b.pages > r.a.pages && r.c.api === 2 && r.skip > 590000 && r.skip <= 600000, r);
  r = await ev(`reset(); __g.api = 403; __g.apiHeaders = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 120) }; due(); await cloudSync(false);
    const skip = LS.get('liveSkipUntil', 0) - Date.now(); __g.api = 200; __g.apiHeaders = {}; localStorage.removeItem('liveSkipUntil'); return { skip };`);
  ok('GitHub 说了几时解禁：就歇到那时（这里是两分钟），不死等 10 分钟', r.skip > 110000 && r.skip < 130000, r);
  r = await ev(`LS.set('ghToken', 'test-token'); reset(); __g.auth = 401; __g.sha = '${S('c')}'; await cloudSync(true); await nap(100);
    const a = { bar: !$('#tokBar').hidden, b: await book(), calls: calls() };
    __g.auth = 200; __g.sha = '${S('e')}'; await cloudSync(true); await nap(100);
    return { a, healed: $('#tokBar').hidden, b: await book() };`);
  ok('令牌被拒：书照样同步（不带令牌再问），书架上出现提醒', r.a.bar && r.a.b && r.a.b.n === 3 && r.a.calls.api === 2 && r.a.calls.auth === 1, r.a);
  ok('令牌好了：提醒自己收起来', r.healed && r.b.ver === snap.e.v, r);
  r = await ev(`LS.set('notes:pc:测试书', [{ t: '第01章 甲', q: '新的正文', k: 0, s: '', n: '错字', at: 5 }]); LS.set('notesDirty', true);
    __g.notesGet = 401; await pushNotes(); await nap(50); const a = { bar: !$('#tokBar').hidden, err: LS.get('notesErr', '') };
    __g.notesGet = 404; LS.set('notesErr', ''); await pushNotes(); await nap(50);
    return { a, bar: !$('#tokBar').hidden, err: LS.get('notesErr', ''), dirty: LS.get('notesDirty', false), put: calls().put };`);
  ok('送笔记时令牌被拒：书架上出现提醒', r.a.bar && r.a.err.includes('令牌'), r.a);
  ok('换好以后笔记送出去了，提醒收起来', !r.bar && r.err === '' && r.dirty === false && r.put === 1, r);
  r = await ev(`LS.set('tokenBad', Date.now()); showTokBar(); const shown = !$('#tokBar').hidden; $('#tokBar').click(); await nap(100); const dlg = document.body.classList.contains('tok-open');
    $('#tokOff').click(); await nap(100); return { shown, dlg, bar: !$('#tokBar').hidden, tok: LS.get('ghToken', ''), closed: !document.body.classList.contains('tok-open') };`);
  ok('点提醒打开换令牌的窗口；选「关掉」以后提醒也没了', r.shown && r.dlg && !r.bar && r.tok === '' && r.closed, r);

  console.log('—— 四、整本重写、进度 ——');
  await fresh(false);
  r = await ev(`
    await importLibrary({ books: [{ key: 'K', title: '百宝', h: 'h1', chapters: mk(5, '旧') }] }, false);
    LS.set('prog:pc:K', { c: 3, t: '第04章 旧4', r: 0.4, at: 111 });
    LS.set('pos:pc:K', { '第01章 旧1': [1, 1], '第02章 旧2': [1, 1], '第03章 旧3': [1, 1], '第04章 旧4': [0.4, 0] });
    LS.set('marks:pc:K', [{ t: '第02章 旧2', r: 0.5, q: 'x', at: 1 }]);
    LS.set('notes:pc:K', [{ t: '第03章 旧3', q: '旧正文3', k: 0, s: '', n: '错字', at: 5 }]);
    await importLibrary({ books: [{ key: 'K', title: '百宝', h: 'h2', chapters: [{ t: '第01章 小费', v: '第一卷 午夜服务费', x: '新正文。'.repeat(500) + '\\n\\n第二段' }] }] }, true);
    const toastText = $('#toast').textContent; await renderShelf();
    const el = [...document.querySelectorAll('#books .book')].find((b) => b.dataset.id === 'pc:K');
    return { ...snapOf('pc:K'), meta: await DB.get('books', 'pc:K'), toastText, shelf: el.querySelector('.prog').textContent, dot: !!el.querySelector('.dot'), recent: $('#recent').textContent };`);
  ok('整本重写：进度回到第一章开头（上次读的时间留着），读过的记录清空', r.prog && r.prog.c === 0 && r.prog.r === 0 && r.prog.t === '第01章 小费' && r.prog.at === 111 && r.pos && Object.keys(r.pos).length === 0, r);
  ok('书签清空、笔记留着；书架 1 章未读、不加红点（跟新书一样）；提示「整本换成了新版」', r.marks === null && r.notes.length === 1 && r.shelf === '1 章未读' && !r.dot && r.toastText.includes('整本换成了新版') && r.meta.j === 1 && r.recent.includes('第01章 小费'), r);
  r = await ev(`await openBook('pc:K'); await nap(400); const o = { c: R.c, top: scroller.scrollTop, info: $('#infoPct').textContent, text: $('#content').textContent.slice(0, 40) }; closeBook(); await nap(200); return o;`);
  ok('打开是新版第一章的开头', r.c === 0 && r.top === 0 && r.info.startsWith('1/1 章') && r.text.includes('新正文'), r);
  r = await ev(`
    const v1 = mk(5, '甲'); await importLibrary({ books: [{ key: 'N', title: '平常', h: 'h1', chapters: v1 }] }, false);
    LS.set('prog:pc:N', { c: 3, t: v1[3].t, r: 0.4, at: 222 });
    LS.set('pos:pc:N', { [v1[0].t]: [1, 1], [v1[1].t]: [1, 1], [v1[2].t]: [1, 1], [v1[3].t]: [0.4, 0] });
    LS.set('marks:pc:N', [{ t: v1[1].t, r: 0.5, q: 'x', at: 1 }]);
    const v2 = v1.map((c) => ({ ...c })); v2[1].x += '改了'; v2.push({ t: '第06章 甲6', v: '第一卷', x: '新的一章' });
    await importLibrary({ books: [{ key: 'N', title: '平常', h: 'h2', chapters: v2 }] }, true);
    return { ...snapOf('pc:N'), meta: await DB.get('books', 'pc:N'), toastText: $('#toast').textContent };`);
  ok('平常的更新（改一章、加一章）：进度、读过的记录、书签都还在；提示 +1 章、红点两章', r.prog.c === 3 && r.prog.r === 0.4 && Object.keys(r.pos).length === 4 && r.pos['第02章 甲2'][1] === 0 && r.marks.length === 1 && r.toastText.includes('+1 章') && r.meta.upd.length === 2, r);
  r = await ev(`
    const v1 = mk(4, '乙'); await importLibrary({ books: [{ key: 'M', title: '改名', h: 'h1', chapters: v1 }] }, false);
    LS.set('prog:pc:M', { c: 2, t: v1[2].t, r: 0.3, at: 333 });
    LS.set('pos:pc:M', { [v1[0].t]: [1, 1], [v1[1].t]: [1, 1], [v1[2].t]: [0.3, 0] });
    const v2 = v1.map((c, i) => ({ ...c, t: '第' + (i + 1) + '回 新名' + i }));
    await importLibrary({ books: [{ key: 'M', title: '改名', h: 'h2', chapters: v2 }] }, true); await fixStale();
    return { ...snapOf('pc:M'), meta: await DB.get('books', 'pc:M') };`);
  ok('只是全部改了章名（正文一样）：不算重写，进度不清', r.prog.c === 2 && r.prog.r === 0.3 && Object.keys(r.pos).length === 3 && r.meta.j === 1, r);
  r = await ev(`
    const v1 = mk(6, '丙');
    await saveBook({ id: 'pc:O', title: '旧APP换的', source: 'pc', size: 1, h: 'x', upd: [], addedAt: 1 }, [{ t: '第01章 新', v: '卷', x: '新的正文' }, { t: '第02章 新二', v: '卷', x: '新的正文二' }]);
    LS.set('prog:pc:O', { c: 4, t: v1[4].t, r: 0.6, at: 444 });
    LS.set('pos:pc:O', Object.fromEntries(v1.slice(0, 5).map((c) => [c.t, [1, 1]])));
    await saveBook({ id: 'pc:P', title: '没变的书', source: 'pc', size: 1, h: 'y', upd: [], addedAt: 1 }, v1);
    LS.set('prog:pc:P', { c: 4, t: v1[4].t, r: 0.6, at: 555 });
    LS.set('pos:pc:P', Object.fromEntries(v1.slice(0, 5).map((c) => [c.t, [1, 1]])));
    await fixStale();
    return { o: snapOf('pc:O'), p: snapOf('pc:P') };`);
  ok('换书那次是旧版 APP 做的：启动时补清；没变的书不受影响', r.o.prog.c === 0 && r.o.prog.t === '第01章 新' && Object.keys(r.o.pos).length === 0 && r.p.prog.c === 4 && Object.keys(r.p.pos).length === 5, r);
  r = await ev(`
    const v1 = mk(5, '丁'); await importLibrary({ books: [{ key: 'Q', title: '正在看', h: 'h1', chapters: v1 }] }, false);
    await openBook('pc:Q'); await nap(300); goChapter(2); await nap(300); R.moved = true; scroller.scrollTop = 600; await nap(400);
    const before = { c: R.c, top: scroller.scrollTop };
    await importLibrary({ books: [{ key: 'Q', title: '正在看', h: 'h2', chapters: [{ t: '第01章 全新', v: '卷', x: '全新的正文。'.repeat(600) + '\\n\\n尾' }] }] }, true); await nap(500);
    const after = { c: R.c, top: scroller.scrollTop, n: R.chapters.length, text: $('#content').textContent.slice(0, 30) };
    closeBook(); await nap(200); return { before, after, end: snapOf('pc:Q') };`);
  ok('正在看旧版时换成了新版：回到新版第一章开头，进度是新版的', r.before.c === 2 && r.before.top > 100 && r.after.c === 0 && r.after.top === 0 && r.after.n === 1 && r.end.prog.t === '第01章 全新' && !Object.keys(r.end.pos).some((t) => t.includes('丁')), r);

  console.log('—— 五、章节改名、位置、弹窗、排队（12-22 自查后补的）——');
  // 不清数据、只是重新载入（就像手机把 APP 从后台清掉又打开）
  const reload = async () => { await send('Page.navigate', { url: `http://127.0.0.1:${WEB}/shufang/index.html?r=${Date.now()}` }); await sleep(1800); await ev(HELPERS); };
  await fresh(false);
  r = await ev(`
    const v1 = mk(6, '甲');
    await importLibrary({ books: [{ key: 'RN', title: '改章号', h: 'h1', chapters: v1 }] }, false);
    LS.set('prog:pc:RN', { c: 4, t: v1[4].t, r: 0.5, at: 777 });
    LS.set('pos:pc:RN', Object.fromEntries(v1.slice(0, 4).map((c) => [c.t, [1, 1]]).concat([[v1[4].t, [0.5, 0]]])));
    LS.set('marks:pc:RN', [{ t: v1[3].t, r: 0.2, q: 'x', at: 1 }]);
    LS.set('notes:pc:RN', [{ t: v1[3].t, q: '甲正文4', k: 0, s: '', n: '错字', at: 5 }]);
    const uid0 = noteUid(LS.get('notes:pc:RN')[0]);
    const ins = { t: '第03章 插进来的', v: '第一卷', x: '新插的一章。'.repeat(300) };
    const v2 = [v1[0], v1[1], ins, ...v1.slice(2).map((c, i) => ({ ...c, t: '第' + String(i + 4).padStart(2, '0') + '章 甲' + (i + 3) }))];
    await importLibrary({ books: [{ key: 'RN', title: '改章号', h: 'h2', chapters: v2 }] }, true);
    await renderShelf();
    const el = [...document.querySelectorAll('#books .book')].find((b) => b.dataset.id === 'pc:RN');
    const m = await DB.get('books', 'pc:RN');
    return { ...snapOf('pc:RN'), upd: m.upd, shelf: el.querySelector('.prog').textContent, uid0, uid1: noteUid(LS.get('notes:pc:RN')[0]) };`);
  ok('中间插一章、后面的章号顺延（正文没变）：只有新插的那章有红点', JSON.stringify(r.upd) === JSON.stringify(['第03章 插进来的']), r.upd);
  ok('读过的记录跟着新章号走，书架算出 3 章未读', r.pos['第04章 甲3'] && r.pos['第04章 甲3'][1] === 1 && r.pos['第05章 甲4'][1] === 1 && r.pos['第06章 甲5'][0] === 0.5 && !r.pos['第03章 甲3'] && r.shelf === '3 章未读', [r.pos, r.shelf]);
  ok('「继续阅读」还是原来那一章', r.prog.t === '第06章 甲5' && r.prog.c === 5 && r.prog.r === 0.5, r.prog);
  ok('书签、笔记也跟过去，笔记的编号不变（电脑上「处理过」的记号还对得上）', r.marks[0].t === '第05章 甲4' && r.notes[0].t === '第05章 甲4' && r.uid1 === r.uid0, [r.marks, r.notes, r.uid0, r.uid1]);
  r = await ev(`
    const v1 = mk(4, '戊');
    await DB.putAll([['content', { id: 'pc:TL', chapters: v1 }], ['books', { id: 'pc:TL', title: '旧存的', source: 'pc', count: 4, j: 1, upd: [], addedAt: 1 }]]);
    LS.set('pos:pc:TL', { [v1[0].t]: [1, 1], '第99章 早就删了的': [1, 1], '第98章 也删了': [1, 1] });
    const before = doneCount('pc:TL', (await DB.get('books', 'pc:TL')).tl);
    await fixStale();
    const b = await DB.get('books', 'pc:TL');
    return { before, tl: b.tl.length, after: doneCount('pc:TL', b.tl) };`);
  ok('删掉、改名的章留下的旧记录不再算「读过」（以前 3，现在 1）；老版本存的书启动时补上章名单', r.before === 3 && r.tl === 4 && r.after === 1, r);
  r = await ev(`
    const base = '一段话。'.repeat(50) + '\\n\\n';
    const c1 = { t: '第01章 写着的', v: '卷', x: base.repeat(20) }, c2 = { t: '第02章 另一章', v: '卷', x: base.repeat(20) };
    await importLibrary({ books: [{ key: 'SC', title: '接着写', h: 'h1', chapters: [c1, c2] }] }, false);
    LS.set('prog:pc:SC', { c: 0, t: c1.t, r: 1, at: 888 });
    LS.set('pos:pc:SC', { [c1.t]: [1, 1], [c2.t]: [0.6, 0] });
    LS.set('marks:pc:SC', [{ t: c2.t, r: 0.6, q: 'x', at: 1 }]);
    await importLibrary({ books: [{ key: 'SC', title: '接着写', h: 'h2', chapters: [{ ...c1, x: c1.x + base.repeat(10) }, { ...c2, x: c2.x + base.repeat(10) }] }] }, true);
    return snapOf('pc:SC');`);
  const near = (a, b) => Math.abs(a - b) < 0.02;
  ok('读完的章后面又接着写了一半长：位置停在原来的结尾（约 67%），不是新的结尾；算没读完', near(r.pos['第01章 写着的'][0], 0.667) && r.pos['第01章 写着的'][1] === 0 && near(r.prog.r, 0.667), r);
  ok('读到 60% 的章变长了：折算成 40%，书签也一样（还是原来那段字）', near(r.pos['第02章 另一章'][0], 0.4) && near(r.marks[0].r, 0.4), r);
  r = await ev(`
    const para = (i) => '这是第' + i + '段。' + '字'.repeat(60);
    const mkx = (n, from = 1) => Array.from({ length: n }, (_, i) => para(i + from)).join('\\n\\n');
    const c1 = { t: '第01章 长的', v: '卷', x: mkx(120) };
    await importLibrary({ books: [{ key: 'AN', title: '跟着读', h: 'h1', chapters: [c1] }] }, false);
    await openBook('pc:AN'); await nap(300);
    R.moved = true; scroller.scrollTop = scroller.scrollHeight; await nap(400);
    const a0 = topAnchor();
    await importLibrary({ books: [{ key: 'AN', title: '跟着读', h: 'h2', chapters: [{ ...c1, x: c1.x + '\\n\\n' + mkx(60, 121) }] }] }, true); await nap(400);
    const a1 = topAnchor(), end1 = { ratio: curRatio(), n: secs()[0].querySelectorAll('p').length };
    scroller.scrollTop = scroller.scrollHeight * 0.5; await nap(400);
    const b0 = topAnchor();
    await importLibrary({ books: [{ key: 'AN', title: '跟着读', h: 'h3', chapters: [{ ...c1, x: mkx(30, 1001) + '\\n\\n' + c1.x + '\\n\\n' + mkx(60, 121) }] }] }, true); await nap(400);
    const b1 = topAnchor();
    const o = { a0: [a0.text.slice(0, 8), Math.round(a0.off)], a1: [a1.text.slice(0, 8), Math.round(a1.off)], end1, b0: [b0.text.slice(0, 8), Math.round(b0.off)], b1: [b1.text.slice(0, 8), Math.round(b1.off)] };
    closeBook(); await nap(200); return o;`);
  ok('正读到章末，后面又写了 60 段：眼前这一段原地不动，没有被带到新的结尾', r.a0[0] === r.a1[0] && Math.abs(r.a0[1] - r.a1[1]) <= 2 && r.end1.ratio < 0.8 && r.end1.n === 180, r);
  ok('读到中间，前面插了 30 段：眼前这一段还是原地不动', r.b0[0] === r.b1[0] && Math.abs(r.b0[1] - r.b1[1]) <= 2, r);
  r = await ev(`
    await openBook('pc:AN'); await nap(300); scroller.scrollTop = 300; await nap(300);
    const p = secs()[0].querySelectorAll('p')[3]; const range = document.createRange(); range.selectNodeContents(p); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); await nap(250);
    const el = secs()[0];
    const cur = (await DB.get('content', 'pc:AN')).chapters[0];
    await importLibrary({ books: [{ key: 'AN', title: '跟着读', h: 'h4', chapters: [{ ...cur, x: cur.x + '\\n\\n又写了一段。' }] }] }, true); await nap(300);
    const during = { same: secs()[0] === el, stale: !!R.stale, selected: getSelection().toString().length > 0 };
    getSelection().removeAllRanges(); await nap(2800);
    const after = { same: secs()[0] === el, stale: !!R.stale, has: $('#content').textContent.includes('又写了一段') };
    closeBook(); await nap(200); return { during, after };`);
  ok('正选着字的时候这一章被改了：先不重画，选中的字还在', r.during.same && r.during.stale && r.during.selected, r.during);
  ok('选完以后自己补画成新的', !r.after.same && !r.after.stale && r.after.has, r.after);
  r = await ev(`
    const c1 = { t: '第01章 暂名', v: '卷', x: '开头写了一点。'.repeat(100) };
    await importLibrary({ books: [{ key: 'ONE', title: '刚开的新书', h: 'h1', chapters: [c1] }] }, false);
    LS.set('prog:pc:ONE', { c: 0, t: c1.t, r: 0.5, at: 999 }); LS.set('pos:pc:ONE', { [c1.t]: [0.5, 0] }); LS.set('marks:pc:ONE', [{ t: c1.t, r: 0.3, q: 'x', at: 1 }]);
    $('#toast').textContent = '';
    await importLibrary({ books: [{ key: 'ONE', title: '刚开的新书', h: 'h2', chapters: [{ t: '第01章 定下来的名字', v: '卷', x: '开头写了一点，又改了几个字。'.repeat(100) }] }] }, true);
    return { toast: $('#toast').textContent, marks: LS.get('marks:pc:ONE', null) };`);
  ok('只有一章的新书改了章名又改了字：不当成「整本重写」，书签不清', !r.toast.includes('整本换成了新版') && r.marks && r.marks.length === 1, r);
  r = await ev(`
    LS.set('marks:pc:旧号', [{ t: 'a', r: 0.1 }]); LS.set('notes:pc:旧号', [{ t: 'a', q: 'q', n: 'n', at: 1 }]); LS.set('prog:pc:旧号', { c: 1, t: 'a', r: 0.2, at: 1 });
    await applyAliases({ '旧号': '新号' });
    return { m: LS.get('marks:pc:新号', null), n: LS.get('notes:pc:新号', null), p: LS.get('prog:pc:新号', null), old: localStorage.getItem('notes:pc:旧号') };`);
  ok('书换了编号：进度、书签、笔记都跟过去（书不在书架上也搬）', r.m && r.m.length === 1 && r.n && r.n.length === 1 && r.p && r.p.c === 1 && r.old === null, r);
  r = await ev(`
    let started = 0;
    await pool(Array.from({ length: 20 }, (_, i) => i), 3, async (x) => { started++; await nap(20); if (x === 2) throw new Error('断了'); }).catch(() => {});
    await nap(400); return { started };`);
  ok('下载时有一个失败：别的就停下，不再把剩下的全下完', r.started <= 6, r);
  r = await ev(`
    const run = restoreBackup({ books: [], covers: [], ls: { syncKey: '"坏人的密钥"', ghToken: '"坏人的令牌"', cloudBooks: '[]', 'prog:pc:Z': '{"c":1,"r":0}', settings: '{}' } });
    await nap(300); const btn = [...document.querySelectorAll('#sheet button')].find((b) => b.textContent.trim() === '恢复'); if (btn) btn.click(); await run;
    return { key: LS.get('syncKey', ''), tok: LS.get('ghToken', ''), prog: LS.get('prog:pc:Z', null), clicked: !!btn };`);
  ok('恢复备份：只收进度、笔记、设置这些，备份文件盖不掉同步密钥和令牌', r.clicked && r.key === '' && r.tok === '' && r.prog && r.prog.c === 1, r);
  r = await ev(`
    const orig = IDBDatabase.prototype.transaction; let thrown = 0;
    IDBDatabase.prototype.transaction = function (...a) { if (!thrown) { thrown = 1; const e = new Error('The database connection is closing.'); e.name = 'InvalidStateError'; throw e; } return orig.apply(this, a); };
    const got = await DB.get('books', 'pc:AN').then((b) => !!b, (e) => 'err:' + e.message);
    IDBDatabase.prototype.transaction = orig;
    const origPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...a) { const q = origPut.apply(this, a); this.transaction.abort(); return q; };
    const res = await Promise.race([DB.put('covers', { id: 'x' }).then(() => 'ok', () => 'rejected'), nap(1500).then(() => 'hung')]);
    IDBObjectStore.prototype.put = origPut;
    const again = await DB.put('covers', { id: 'x2' }).then(() => 'ok', () => 'rejected'); await DB.del('covers', 'x2');
    return { thrown, got, res, again };`);
  ok('存储的连接失效了：自动重连再试，照样读得到', r.thrown === 1 && r.got === true, r);
  ok('存储的事务被打断：马上报错而不是永远等着；之后还能照常写', r.res === 'rejected' && r.again === 'ok', r);

  await fresh();
  r = await ev(`reset(); await cloudSync(true); await openBook('pc:测试书'); await nap(300);
    __g.sha = '${S('d')}'; due(); await cloudSync(false); await nap(200);
    return { open: document.body.classList.contains('pick-open'), pending: LS.get('pickPending', false), asked: LS.get('pickAsked', []) };`);
  ok('看书时来了新书：先记着不打断，也还不算「问过」', !r.open && r.pending === true && !r.asked.includes('另一本'), r);
  await reload();
  r = await ev(`await nap(600); const open = document.body.classList.contains('pick-open'); $('#pickLater').click(); await nap(100); return { open, pending: LS.get('pickPending', false), asked: LS.get('pickAsked', []) };`);
  ok('APP 被系统重新载入以后：没有忘，回到书架就弹出「同步哪些书」', r.open && !r.pending && r.asked.includes('另一本'), r);
  r = await ev(`__g.sha = '${S('d')}'; reset(); await cloudSync(true); await nap(200); const o = { open: document.body.classList.contains('pick-open'), toast: $('#toast').textContent }; $('#pickLater').click(); return o;`);
  ok('点了「以后再说」之后手动点同步，就算电脑没有新内容也照样再问', r.open, r);
  r = await ev(`const cur = (await DB.get('content', 'pc:测试书')).chapters; let puts = 0; const p0 = DB.putAll; DB.putAll = (pairs) => { if (pairs.some((p) => p[0] === 'content')) puts++; return p0(pairs); };
    await importLibrary({ books: [{ key: '测试书', title: '测试书', h: 'newh', oc: cur, chapters: cur.map((c) => ({ ...c })) }] }, true);
    DB.putAll = p0; return { puts, h: (await DB.get('books', 'pc:测试书')).h };`);
  ok('电脑上只是重新存了一下、内容没变：手机不重写整本书的正文', r.puts === 0 && r.h === 'newh', r);
  r = await ev(`LS.set('cloudVer', ''); LS.set('cloudAt', 0); __g.sha = '${S('b')}'; await cloudSync(true, false); document.body.classList.remove('pick-open');
    reset(); __g.sha = '${S('c')}'; __g.delay = 500; due();
    const p1 = cloudSync(false); await nap(120);                    // 自动的那一次正在跑
    forceResync(); const p2 = cloudSync(true, false); await nap(60); // 这时候手动点了一下（比如在「同步哪些书」里点了完成）
    const label = $('#btnSync').textContent;
    await p1; await p2; await nap(100); __g.delay = 0; document.body.classList.remove('pick-open');
    return { label, calls: calls(), b: await book(), force: LS.get('forceSync', false), end: $('#btnSync').textContent };`);
  ok('自动同步正跑着的时候手动点同步：不会被当成没点，按钮马上显示「同步中」', r.label.includes('同步中'), r);
  ok('等前一次跑完，自己再从头对一遍（问了两次、目录拿了两次），「重新对一遍」的要求没有丢', r.calls.api === 2 && r.calls.raw >= 5 && r.force === false && r.b.n === 3 && r.end === '同步', r);
} catch (err) { console.log('测试脚本出错：', err.message); fails++; }
if (pageErrors.length) { console.log('页面里冒出来的错误：\n  ' + pageErrors.join('\n  ')); fails++; }
console.log(fails ? `共 ${total} 项，有 ${fails} 项没过` : `共 ${total} 项，全部通过`);
await done(fails ? 1 : 0);
