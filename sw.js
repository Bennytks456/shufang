// 离线缓存：联网时先拿最新版（3 秒拿不到就用缓存），断网时用缓存
const CACHE = 'shufang-shell';
const FONT_CACHE = 'shufang-fonts';
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net'];
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'zip.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
const pathOf = (u) => new URL(u).pathname;

// 同一个文件只留最后存的那一份。
// 网页里写的是 app.js?v=16.4.0、app.js?v=16.5.0 这样带版本号的网址，每发一版就多存一份；
// 以前断网或者网慢时是「不看问号后面的」随便拿一份，拿到的是最早存的那份：旧版的程序配上新版的数据
async function keepOnly(c, req) {
  const path = pathOf(req.url);
  for (const k of await c.keys()) if (k.url !== req.url && pathOf(k.url) === path) await c.delete(k);
}

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k !== FONT_CACHE) await caches.delete(k);
    const c = await caches.open(CACHE);
    // 以前不小心存下的书包、版本号文件，清掉
    for (const req of await c.keys()) if (req.url.includes('/shufang-data/') || req.url.includes('version.json')) await c.delete(req);
    // 以前同一个文件存了好几份的：只留最后存的（刚装上时存的就是现在这一版）
    const last = new Map();
    for (const req of await c.keys()) last.set(pathOf(req.url), req.url);
    for (const req of await c.keys()) if (last.get(pathOf(req.url)) !== req.url) await c.delete(req);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // 字体：用过一次就存起来，断网也能用
  if (FONT_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(FONT_CACHE).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith('library.json') || url.pathname.endsWith('version.json') || url.pathname.includes('/shufang-data/')) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const net = fetch(e.request, { cache: 'no-cache' }).then((r) => {
      if (r.ok) c.put(e.request, r.clone()).then(() => keepOnly(c, e.request)).catch(() => {});
      return r;
    });
    net.catch(() => {}); // 等超时了才失败的，不用再报一次
    const timeout = new Promise((ok) => setTimeout(ok, 3000));
    try {
      const r = await Promise.race([net, timeout]);
      if (r && r.ok) return r; // 网上给的是 404、5xx（托管出毛病）就不用它，用存着的那份
    } catch (err) { /* 断网 */ }
    return (await c.match(e.request)) || (await c.match(e.request, { ignoreSearch: true })) || net;
  })());
});
