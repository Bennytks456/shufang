'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

/* ---------- 存储 ---------- */
const DB = (() => {
  let dbp;
  const drop = () => { dbp = null; }; // 连接没了（手机把网页冻住、挤掉过）：下次用的时候重新连，不用划掉重开
  function open() {
    if (!dbp) dbp = new Promise((ok, no) => {
      const r = indexedDB.open('shufang', 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const s of ['books', 'content', 'covers']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      };
      r.onsuccess = () => { const db = r.result; db.onclose = drop; db.onversionchange = () => { db.close(); drop(); }; ok(db); };
      r.onerror = () => { drop(); no(r.error || new Error('打不开存储')); };
    });
    return dbp;
  }
  // stores：一张表的名字，或者几张表的名单（一起成功、一起失败）
  async function tx(stores, mode, fn, again = true) {
    let t;
    try { t = (await open()).transaction(stores, mode); }
    catch (e) { drop(); if (again) return tx(stores, mode, fn, false); throw e; } // 连接已经失效：重连再试一次
    return new Promise((ok, no) => {
      let req;
      const fail = () => {
        const e = t.error || (req && req.error) || new Error('存储出错');
        if (/UnknownError|InvalidStateError/.test(e.name || '') || /connection|closing/i.test(e.message || '')) drop();
        no(e);
      };
      t.oncomplete = () => ok(req && req.result);
      t.onabort = t.onerror = fail; // 以前只接 onerror：事务被中途打断时永远等不到结果，「同步中…」就卡死了
      try { req = fn(typeof stores === 'string' ? t.objectStore(stores) : t); }
      catch (e) { try { t.abort(); } catch (x) { /* 已经断了 */ } no(e); }
    });
  }
  return {
    all: (s) => tx(s, 'readonly', (o) => o.getAll()),
    get: (s, k) => tx(s, 'readonly', (o) => o.get(k)),
    put: (s, v) => tx(s, 'readwrite', (o) => o.put(v)),
    del: (s, k) => tx(s, 'readwrite', (o) => o.delete(k)),
    // 几条记录一起写（[[表, 记录], …]）：要么都写上，要么都没写
    putAll: (pairs) => tx([...new Set(pairs.map((p) => p[0]))], 'readwrite', (t) => { pairs.forEach(([s, v]) => t.objectStore(s).put(v)); }),
  };
})();

const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
};

const FONTS = [
  { id: 'sys', name: '苹方', css: '-apple-system, "PingFang SC", sans-serif' },
  { id: 'serif', name: '思源宋体', css: '"Noto Serif SC", "Songti SC", serif', href: 'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;700&display=swap' },
  { id: 'kai', name: '霞鹜文楷', css: '"LXGW WenKai Screen", "Kaiti SC", serif', href: 'https://cdn.jsdelivr.net/npm/lxgw-wenkai-screen-webfont@1.7.0/lxgwwenkaigbscreen.css' },
  { id: 'sans', name: '思源黑体', css: '"Noto Sans SC", "PingFang SC", sans-serif', href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;700&display=swap' },
  { id: 'xiaowei', name: '站酷小薇', css: '"ZCOOL XiaoWei", serif', href: 'https://fonts.googleapis.com/css2?family=ZCOOL+XiaoWei&display=swap' },
];
// 英文字体：只管英文字母和数字，中文标点（“”…·）仍用中文字体
const EN_FONTS = [
  { id: 'none', name: '跟中文' },
  { id: 'literata', name: 'Literata', g: 'Literata' },
  { id: 'lora', name: 'Lora', g: 'Lora' },
  { id: 'garamond', name: 'EB Garamond', g: 'EB+Garamond' },
  { id: 'merri', name: 'Merriweather', g: 'Merriweather' },
  { id: 'sourceserif', name: 'Source Serif', g: 'Source+Serif+4' },
  { id: 'crimson', name: 'Crimson Pro', g: 'Crimson+Pro' },
  { id: 'baskerville', name: 'Baskerville', g: 'Libre+Baskerville' },
  { id: 'inter', name: 'Inter', g: 'Inter' },
  { id: 'nunito', name: 'Nunito', g: 'Nunito' },
];
const EN_RANGE = { latin: 'U+0020-007E, U+00A0-00B6, U+00B8-00FF', 'latin-ext': 'U+0100-024F, U+1E00-1EFF' };
const enLoaded = new Set();
async function loadEnFont(f) {
  if (!f || !f.g || enLoaded.has(f.id)) return;
  enLoaded.add(f.id);
  try {
    const url = `https://fonts.googleapis.com/css2?family=${f.g}:ital,wght@0,400;0,700;1,400&display=swap`;
    const css = await (await fetch(url)).text();
    let out = '';
    for (const m of css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g)) {
      if (!EN_RANGE[m[1]]) continue;
      out += '@font-face{' + m[2].replace(/font-family:[^;]+;/, `font-family:'EN-${f.id}';`)
        .replace(/unicode-range:[^;}]+;?/, `unicode-range:${EN_RANGE[m[1]]};`) + '}\n';
    }
    const st = document.createElement('style'); st.textContent = out; document.head.append(st);
  } catch (e) { enLoaded.delete(f.id); } // 没网：下次再试，先用中文字体里的英文
}

const THEMES = [
  { id: 'paper', name: '米黄', c: '#f6f1e7' }, { id: 'white', name: '纯白', c: '#ffffff' },
  { id: 'parch', name: '羊皮纸', c: '#e9dcc0' }, { id: 'green', name: '护眼绿', c: '#cfe3c9' },
  { id: 'blue', name: '淡蓝', c: '#dfe8f0' }, { id: 'gray', name: '浅灰', c: '#e4e4e1' },
  { id: 'night', name: '夜间', c: '#16161a', dark: true }, { id: 'black', name: '纯黑', c: '#000000', dark: true },
];
const TYPE_DEFAULTS = { fs: 19, lh: 1.85, pg: 0.7, ls: 0, pad: 22, font: 'serif', en: 'none' };
const DEFAULTS = { ...TYPE_DEFAULTS, theme: 'paper', lastDay: 'paper', auto: true, bright: 100, warm: false, warmLv: 18, mode: 'tap', flow: 'swipe', ttsRate: 1, ttsVoice: '' };
const savedSettings = LS.get('settings', {});
const settings = Object.assign({}, DEFAULTS, savedSettings);
if ('serif' in settings) { if (!savedSettings.font) settings.font = settings.serif ? 'serif' : 'sys'; delete settings.serif; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
const isDark = (t) => !!(THEMES.find((x) => x.id === t) || {}).dark;
const effTheme = () => (settings.auto && darkMQ.matches && !isDark(settings.theme) ? 'night' : settings.theme);
const loadedFonts = new Set();
function loadFont(f) {
  if (!f.href || loadedFonts.has(f.id)) return;
  loadedFonts.add(f.id);
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.crossOrigin = 'anonymous'; l.href = f.href; document.head.append(l);
}
function saveSettings() { LS.set('settings', settings); applySettings(); }
function applySettings() {
  const st = document.documentElement.style;
  const font = FONTS.find((f) => f.id === settings.font) || FONTS[0];
  const en = EN_FONTS.find((f) => f.id === settings.en) || EN_FONTS[0];
  loadFont(font); loadEnFont(en);
  st.setProperty('--fs', settings.fs + 'px');
  st.setProperty('--lh', settings.lh.toFixed(2));
  st.setProperty('--pg', settings.pg + 'em');
  st.setProperty('--ls', settings.ls + 'em');
  st.setProperty('--pad', settings.pad + 'px');
  st.setProperty('--face', (en.g ? `"EN-${en.id}", ` : '') + font.css);
  document.body.dataset.theme = effTheme();
  $('#dim').style.opacity = (1 - settings.bright / 100).toFixed(2);
  $('#warm').style.opacity = settings.warm ? (settings.warmLv / 100).toFixed(2) : '0';
  syncPanel();
  const meta = document.querySelector('meta[name=theme-color]');
  meta.content = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#f6f1e7';
}
darkMQ.addEventListener('change', applySettings);

function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms);
}
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- 解析：txt ---------- */
const NUM = '0-9０-９零〇一二两三四五六七八九十百千万';
const CHAP_RE = new RegExp(`^(第[${NUM}]+[章回节集话篇]|序章|序言|楔子|引子|尾声|后记|番外|前言|终章)`);
const VOL_RE = new RegExp(`^第[${NUM}]+[卷部]`);

function decodeText(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); }
  catch { return new TextDecoder('gb18030').decode(u8); }
}

function parseTxt(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const chapters = [];
  let vol = '', cur = null, pre = [];
  for (const raw of lines) {
    const line = raw.replace(/^[\s　]+|[\s　]+$/g, '').replace(/^#+\s*/, '');
    if (line && line.length <= 40 && VOL_RE.test(line) && !CHAP_RE.test(line)) {
      vol = line; continue;
    }
    if (line && line.length <= 40 && CHAP_RE.test(line)) {
      cur = { t: line, v: vol, x: '' }; chapters.push(cur); continue;
    }
    if (cur) cur.x += raw + '\n'; else pre.push(raw);
  }
  const preText = pre.join('\n').trim();
  if (!chapters.length) {
    // 没认出章节：按长度切
    const out = [];
    for (let i = 0, n = 1; i < preText.length; n++) {
      let end = Math.min(preText.length, i + 6000);
      const nl = preText.indexOf('\n', end);
      if (nl > 0 && nl - end < 2000) end = nl;
      out.push({ t: `第${n}节`, v: '', x: preText.slice(i, end) });
      i = end;
    }
    return out;
  }
  if (preText.length > 30) chapters.unshift({ t: '前言', v: '', x: preText });
  return chapters;
}

/* ---------- 解析：epub ---------- */
async function parseEpub(buf) {
  const zip = await readZip(buf);
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const container = xml(await zip.text('META-INF/container.xml'));
  const opfPath = container.querySelector('rootfile').getAttribute('full-path');
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opf = xml(await zip.text(opfPath));
  const resolve = (dir, href) => {
    const parts = (dir + decodeURIComponent(href.split('#')[0])).split('/');
    const out = [];
    for (const p of parts) { if (p === '..') out.pop(); else if (p !== '.') out.push(p); }
    return out.join('/');
  };
  const manifest = {};
  opf.querySelectorAll('manifest > item').forEach((it) => {
    manifest[it.getAttribute('id')] = { href: resolve(base, it.getAttribute('href')), props: it.getAttribute('properties') || '', type: it.getAttribute('media-type') };
  });
  const title = (opf.getElementsByTagName('dc:title')[0] || {}).textContent;

  // 目录标题
  const labels = {};
  const navItem = Object.values(manifest).find((m) => m.props.includes('nav'));
  const ncxItem = Object.values(manifest).find((m) => m.type === 'application/x-dtbncx+xml');
  try {
    if (navItem) {
      const d = new DOMParser().parseFromString(await zip.text(navItem.href), 'text/html');
      const dir = navItem.href.slice(0, navItem.href.lastIndexOf('/') + 1);
      d.querySelectorAll('nav a[href]').forEach((a) => {
        const k = resolve(dir, a.getAttribute('href'));
        if (!labels[k]) labels[k] = a.textContent.trim();
      });
    } else if (ncxItem) {
      const d = xml(await zip.text(ncxItem.href));
      const dir = ncxItem.href.slice(0, ncxItem.href.lastIndexOf('/') + 1);
      d.querySelectorAll('navPoint').forEach((np) => {
        const src = np.querySelector('content').getAttribute('src');
        const k = resolve(dir, src);
        if (!labels[k]) labels[k] = np.querySelector('navLabel').textContent.trim();
      });
    }
  } catch (e) { console.warn('目录解析失败', e); }

  const chapters = [];
  let vol = '';
  for (const ref of opf.querySelectorAll('spine > itemref')) {
    const m = manifest[ref.getAttribute('idref')];
    if (!m) continue;
    const html = await zip.text(m.href);
    if (!html) continue;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style').forEach((e) => e.remove());
    doc.querySelectorAll('br').forEach((e) => e.replaceWith('\n'));
    doc.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,li,blockquote,section').forEach((e) => e.append('\n'));
    let lines = (doc.body ? doc.body.textContent : '').split('\n').map((s) => s.trim()).filter(Boolean);
    const head = ((doc.querySelector('h1,h2,h3') || {}).textContent || '').trim();
    let t = (labels[m.href] || head).trim();
    if (head && lines[0] === head && head.length <= 40 && lines.length > 1) lines = lines.slice(1);
    if (lines.join('').length < 20) {
      if (t && VOL_RE.test(t)) vol = t; // 卷首页
      continue;
    }
    if (!t) t = lines[0].length <= 40 ? lines[0] : `第${chapters.length + 1}节`;
    if (lines[0] === t) lines = lines.slice(1);
    chapters.push({ t, v: vol, x: lines.join('\n') });
  }
  if (!chapters.length) throw new Error('这本 epub 里没读到正文');
  return { title, chapters };
}

/* ---------- 导入 ---------- */
function newId() { return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

// keepContent：正文跟手机里存着的一模一样，只存书的信息（大书一本 8 MB，不用白写一遍）
async function saveBook(meta, chapters, keepContent) {
  meta.count = chapters.length;
  meta.tl = chapters.map((c) => c.t); // 章名单：书架算「几章未读」时只认现在还在的章
  meta.updatedAt = Date.now();
  if (keepContent) await DB.put('books', meta);
  else await DB.putAll([['content', { id: meta.id, chapters }], ['books', meta]]); // 正文和书的信息一起写，不会只写上一半
}

const VERSION = '16.5.0'; // 大功能升第一位，小改动升第二位，小修补升第三位

// 每本「我的书」的同步开关：true 同步，false 不同步，没记录 = 新书，还没决定
const choices = () => LS.get('syncChoice', {});
function setChoice(k, v) { const c = choices(); c[k] = v; LS.set('syncChoice', c); }
async function migrateChoices() {
  if (localStorage.getItem('syncChoice') != null) return;
  const c = {};
  for (const b of await DB.all('books')) if (b.source === 'pc') c[b.id.slice(3)] = true;
  for (const k of LS.get('hiddenPc', [])) c[k] = false;
  LS.set('syncChoice', c); localStorage.removeItem('hiddenPc');
}

/* 电脑上书改过名：aliases = { 曾经用过的编号: 现在的编号 }
   手机上用旧编号存的书并回现在那本：现在那本还没有，就整本搬过去（不用重新下载）；已经有了，就删掉重复的，进度挑有的留 */
async function applyAliases(aliases) {
  if (!aliases) return;
  const ch = choices();
  for (const [alias, key] of Object.entries(aliases)) {
    if (alias === key) continue;
    if (alias in ch) { if (ch[alias] === true && ch[key] !== true) ch[key] = true; delete ch[alias]; }
    const from = 'pc:' + alias, to = 'pc:' + key;
    for (const pre of ['prog:', 'pos:', 'marks:', 'notes:']) { // 书不在书架上（删过）也要搬：这些本来就是留着的
      const v = localStorage.getItem(pre + from);
      if (v === null) continue;
      const cur = localStorage.getItem(pre + to);
      if (cur === null) localStorage.setItem(pre + to, v);
      else if (pre === 'marks:' || pre === 'notes:') { try { localStorage.setItem(pre + to, JSON.stringify([...JSON.parse(cur), ...JSON.parse(v)])); } catch (e) { /* 留着现在那份 */ } }
      localStorage.removeItem(pre + from);
      if (pre === 'notes:') LS.set('notesDirty', true); // 笔记换了书的编号：重新送一次给电脑
    }
    const b = await DB.get('books', from);
    if (!b) continue;
    const cv = await DB.get('covers', from);
    if (cv) { if (!(await DB.get('covers', to))) { cv.id = to; await DB.put('covers', cv); } await DB.del('covers', from); }
    if (!(await DB.get('books', to))) {
      const c = await DB.get('content', from);
      b.id = to; await DB.put('books', b);
      if (c) { c.id = to; await DB.put('content', c); }
    }
    await DB.del('books', from); await DB.del('content', from);
  }
  LS.set('syncChoice', ch);
}

// cloud=true：自动同步，只收开关打开的书；false：手动导入旧格式的 .json，全部放上书架并打开开关
async function importLibrary(lib, cloud) {
  await applyAliases(lib.aliases);
  const books = await DB.all('books');
  const ch = choices();
  if (!cloud) { for (const b of lib.books || []) ch[b.key] = true; LS.set('syncChoice', ch); }
  const changed = [];
  for (const b of lib.books || []) {
    if (ch[b.key] !== true) continue;
    const id = 'pc:' + b.key;
    const old = books.find((x) => x.id === id);
    const size = b.chapters.reduce((n, c) => n + c.x.length, 0);
    const same = b.h ? old && old.h === b.h : old && old.count === b.chapters.length && old.size === size;
    if (same) continue;
    const added = old ? b.chapters.length - old.count : 0;
    // 红点按章名记（删章、插章都不会错位）。标的是：新加的章，和读过（哪怕一点）之后又改过的章
    let upd = [], diffs = !old, oc = [], rewritten = false, sameParts = false;
    const back = new Map(); // 只改了名的章：旧章名 → 新章名
    if (old) {
      oc = Array.isArray(b.oc) ? b.oc : ((await DB.get('content', id)) || {}).chapters || [];
      const now = new Set(b.chapters.map((c) => c.t)), had = new Set(oc.map((c) => c.t));
      // 整本重写：旧的章名、旧的正文一个都不剩。手机上当成从头开始的书。
      // 旧的不到 3 章不算：只有一两章的新书，改个章名再改几个字就会被当成重写
      const texts = new Set(oc.map((c) => c.x));
      rewritten = oc.length >= 3 && b.chapters.length > 0 && !b.chapters.some((c) => had.has(c.t) || texts.has(c.x));
      if (rewritten) resetReading(id, b.chapters[0].t);
      else {
        // 只改了章名、重排了章号（正文一个字没变）：读到哪、读没读过、书签、笔记都跟着新名字走，也不算「有更新」
        const gone = new Map(oc.filter((c) => !now.has(c.t)).map((c) => [c.x, c.t])); // 名字已经不在了的旧章：正文 → 旧章名
        for (const c of b.chapters) { const ot = !had.has(c.t) && gone.get(c.x); if (ot) { back.set(ot, c.t); gone.delete(c.x); } }
        if (back.size) followRenames(id, back);
      }
      const p = progOf(id), pos = getPos(id);
      const oldUpd = updTitles(old.upd, oc);
      const set = new Set(oldUpd.map((t) => back.get(t) || t).filter((t) => now.has(t)));
      const oldBy = new Map(oc.map((c) => [back.get(c.t) || c.t, c])); // 按章名对照，中间插章、删章不会让后面的章都算「改过」
      const scale = new Map(); // 变长变短了的章：章名 → 旧字数 ÷ 新字数
      if (oc.length !== b.chapters.length || oc.some((c, i) => c.t !== b.chapters[i].t)) diffs = true;
      b.chapters.forEach((c, i) => {
        const o = oldBy.get(c.t);
        if (o && o.x === c.x) return;
        diffs = true;
        if (o && o.x.length && c.x.length && o.x.length !== c.x.length) scale.set(c.t, o.x.length / c.x.length);
        const touched = pos ? !!pos[c.t] : !!p && i <= p.c;
        if (p && (!o || touched)) set.add(c.t);
      });
      upd = rewritten ? [] : [...set]; // 整本重写的跟新书一样：全算没读，不用再满篇红点
      markUnread(id, upd, scale);
      // 每一章都还是手机里存着的那一份（连卷名都没变）：正文不用重写
      sameParts = oc.length === b.chapters.length && oc.every((c, i) => c.f && c.f === b.chapters[i].f);
    }
    const meta = { id, title: b.title, source: 'pc', size, h: b.h, upd, j: 1, addedAt: old ? old.addedAt : Date.now(),
      newAt: diffs ? Date.now() : (old && (old.newAt || old.updatedAt)) || Date.now() }; // newAt：内容上次有变化的时间，给书架「最近更新」排序用
    await saveBook(meta, b.chapters, sameParts);
    const coverChanged = await syncPcCover(id, b.cover, b.coverId);
    const pg = progOf(id);
    if (pg && old) { // 进度跟着章名走
      const t = pg.t || (oc[pg.c] || {}).t;
      const ni = t ? b.chapters.findIndex((c) => c.t === t) : -1;
      if (ni >= 0 && (ni !== pg.c || !pg.t)) LS.set('prog:' + id, { ...pg, c: ni, t });
    }
    if (R.book && R.book.id === id) { // 正在看这本：按章名对回当前这一章，内容有变就原地重画
      const curT = (R.chapters[R.c] || {}).t, ratio = curRatio(), moved = R.moved, was = R.chapters, anchor = topAnchor();
      // 屏幕上现在摆着的那几章（上下连着读时不止一章）一个字没变、位置也没变：不用重画，免得每分钟同步一次就闪一下。
      // 摆着的是原来的最后一章、后面又多了新章，要重画，章末才会出现「下一章」
      const shown = secs().map((el) => +el.dataset.i);
      const untouched = shown.length > 0 && shown.every((i) => was[i] && b.chapters[i] && was[i].t === b.chapters[i].t && was[i].x === b.chapters[i].x)
        && !(shown.includes(was.length - 1) && b.chapters.length !== was.length);
      R.chapters = b.chapters; R.book = meta;
      const nowT = back.get(curT) || curT; // 正在看的这一章要是只改了名，跟着新名字走
      let ni = b.chapters.findIndex((c) => c.t === nowT);
      if (ni < 0) ni = Math.min(R.c, b.chapters.length - 1);
      // 按比例只是备用的办法（屏幕上那一段自己被改掉了才用），也按字数折算一下
      const wasCur = was[R.c], nowCur = b.chapters[ni];
      const r2 = wasCur && nowCur && nowCur.x.length ? clamp(ratio * wasCur.x.length / nowCur.x.length, 0, 1) : ratio;
      if (rewritten) { ttsStop(); resetReading(id, b.chapters[0].t); R.c = 0; renderChapter(0); R.moved = false; } // 正在看的旧版没了：回到新版第一章开头
      else if (diffs && !untouched) {
        R.c = ni;
        if (selActive()) { R.stale = true; setTimeout(redrawStale, 1500); } // 正选着字：一重画选中的字就没了，等选完再画
        else { renderChapter(r2, anchor); R.moved = moved; }
        if (TTS.on) TTS.ci = ni;
      } else if (diffs) updateInfo(); // 别的章变了：只更新章数
      if (diffs) {
        $('#chapSlider').max = R.chapters.length - 1;
        if (findBook === id && findQ) runFind(findQ); // 搜索结果记的是旧的第几章：照原来的词重搜一遍
        if (document.body.classList.contains('toc-open')) renderTocTab();
      }
    }
    if (old && old.title !== b.title) changed.push(`《${old.title}》改名为《${b.title}》`);
    if (!diffs) { if (coverChanged && old) changed.push(`《${b.title}》换了封面`); continue; } // 内容一样：只提示封面、改名
    changed.push(!old ? `新书《${b.title}》` : rewritten ? `《${b.title}》整本换成了新版，从第一章看起` : added > 0 ? `《${b.title}》+${added} 章` : `《${b.title}》有改动`);
  }
  // 电脑上设为「不同步」的书：从书架移除，阅读进度留着
  for (const k of lib.excluded || []) {
    const b = books.find((x) => x.id === 'pc:' + k);
    if (!b) continue;
    await DB.del('books', b.id); await DB.del('content', b.id);
    changed.push(`《${b.title}》设为不同步，已移出书架`);
  }
  const say = quietSync && R.book ? changed.filter((m) => !/有改动$|换了封面$/.test(m)) : changed;
  if (say.length) toast('已同步：' + say.join('，'), 3500);
  else if (!cloud) toast('书都是最新的');
  return changed.length;
}

async function importFile(file) {
  const name = file.name.replace(/\.[^.]+$/, '').replace(/[《》]/g, '').trim();
  const ext = (file.name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase();
  const buf = await file.arrayBuffer();
  if (ext === 'json') {
    const lib = JSON.parse(decodeText(buf));
    if (lib.format === 'shufang-backup') return restoreBackup(lib);
    if (!lib.books) throw new Error('不是书房导出的书包');
    return importLibrary(lib);
  }
  let title = name, chapters;
  if (ext === 'epub') {
    const r = await parseEpub(buf);
    title = r.title || name; chapters = r.chapters;
  } else {
    chapters = parseTxt(decodeText(buf));
  }
  await saveBook({ id: newId(), title, source: 'import', addedAt: Date.now() }, chapters);
  toast(`《${title}》已导入，共 ${chapters.length} 章`);
}

$('#fileInput').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  for (const f of files) {
    toast(`正在导入 ${f.name}…`, 60000);
    try { await importFile(f); }
    catch (err) { console.error(err); toast(`${f.name} 导入失败：${err.message}`, 4000); }
  }
  renderShelf();
});

// 云同步：电脑把书加密后放到 shufang-data，手机用密钥解开
const DATA = new URL('../shufang-data/', location.href).href;
const normKey = (k) => k.toUpperCase().replace(/[^A-Z0-9]/g, '');

// 从密钥算出解密钥匙很费时（故意的，防暴力破解），同一个盐算一次就记住
const keyCache = new Map();
function getKeys(key, salt) {
  const id = normKey(key) + ':' + Array.from(salt).join(',');
  if (!keyCache.has(id)) keyCache.set(id, (async () => {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(normKey(key)), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 200000, hash: 'SHA-256' }, base, 256);
    return {
      aes: await crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']),
      mac: await crypto.subtle.importKey('raw', bits, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    };
  })().catch((e) => { keyCache.delete(id); throw e; }));
  return keyCache.get(id);
}
async function gunzipText(buf) {
  const out = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(out).text();
}
async function aesOpen(k, iv, data) {
  try { return await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, k.aes, data); }
  catch { throw new Error('密钥不对'); }
}
/* 数据从哪里拿，有两条路。
   快的：先问 GitHub「电脑最新传的是哪一版」（live 分支，电脑一发现文件变了就传），再直接拿那一版的文件，电脑传完马上就有；
   慢的：网页托管（main 分支），电脑最多 5 分钟才更新它一次，生效还要再等半分钟。
   快的问不到（没网、被限流）就返回 null，走慢的。贴过令牌的话带着令牌问（不容易被限流），令牌过期就不带再问一次 */
async function liveBase(manual) {
  if (!manual && Date.now() < LS.get('liveSkipUntil', 0)) return null; // 刚被限流过：自动同步先歇一会，别每分钟去碰钉子
  const heads = ghToken() ? [{ Authorization: 'Bearer ' + ghToken() }, {}] : [{}];
  let skip = 0, down = 0;
  for (const h of heads) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetch('https://api.github.com/repos/' + GH_REPO + '/git/ref/heads/live',
        { cache: 'no-store', signal: ctl.signal, headers: { ...h, Accept: 'application/vnd.github+json' } });
      if (h.Authorization) { if (r.status === 401) setTokenBad(true); else if (r.ok) setTokenBad(false); } // 令牌过期、被删：书架上提醒去换
      if (!r.ok) {
        if (r.status === 403 || r.status === 429) { // 问得太勤被限流：等到 GitHub 说的解禁时间（最多一小时）；没说就歇 10 分钟
          const reset = +r.headers.get('x-ratelimit-reset') * 1000, now = Date.now();
          skip = Math.max(skip, r.headers.get('x-ratelimit-remaining') === '0' && reset > now && reset < now + 3600000 ? reset + 5000 : now + 600000);
        }
        continue;
      }
      const sha = ((await r.json()).object || {}).sha || '';
      if (/^[0-9a-f]{40}$/.test(sha)) return 'https://raw.githubusercontent.com/' + GH_REPO + '/' + sha + '/';
    } catch (e) { down++; /* 换下一种问法 */ } finally { clearTimeout(timer); }
  }
  if (down === heads.length) skip = Math.max(skip, Date.now() + 120000); // 根本连不上 GitHub 的接口（超时、被挡）
  if (skip) LS.set('liveSkipUntil', skip);
  return null;
}
// 按章：目录
async function fetchIdx(key, v, base = DATA) {
  const r = await fetch(base + 'idx.bin' + (base === DATA ? '?' + v : ''), { cache: 'no-store' });
  if (!r.ok) throw new Error('no-idx');
  const u8 = new Uint8Array(await r.arrayBuffer());
  if (String.fromCharCode(...u8.subarray(0, 3)) !== 'SF2') throw new Error('no-idx');
  LS.set('salt2', Array.from(u8.slice(3, 19), (b) => b.toString(16).padStart(2, '0')).join('')); // 送笔记时用同一把钥匙，不用再算一遍
  const k = await getKeys(key, u8.slice(3, 19));
  return { idx: JSON.parse(await gunzipText(await aesOpen(k, u8.subarray(19, 31), u8.subarray(31)))), k };
}
// 按章：一章（或一张封面）
async function fetchPart(k, f, base = DATA) {
  const r = await fetch(base + 'c/' + f + '.bin', { cache: base === DATA ? 'force-cache' : 'no-store' }); // 文件名就是内容编号，内容不会变，可以放心用缓存
  if (!r.ok) throw new Error('下载失败 ' + f);
  const u8 = new Uint8Array(await r.arrayBuffer());
  return gunzipText(await aesOpen(k, u8.subarray(0, 12), u8.subarray(12)));
}
// 本地章节的编号（跟电脑上一样的算法），用来认出哪些章不用重新下载
async function partId(k, ch) {
  const sig = await crypto.subtle.sign('HMAC', k.mac, new TextEncoder().encode(JSON.stringify({ t: ch.t, v: ch.v, x: ch.x })));
  return Array.from(new Uint8Array(sig).subarray(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}
// 同时最多下 n 个
async function pool(items, n, fn) {
  let i = 0, failed = false; // 有一个失败了，别的就不再往下拿（以前会接着把剩下的全下完）
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length && !failed) { try { await fn(items[i++]); } catch (e) { failed = true; throw e; } }
  }));
}

// 书房开着时每分钟自动看一次有没有新的（用户 2026-12-19 定的，之前是 20 分钟）；点「同步」按钮不受限制。
// 定时器 60 秒跳一次，这里留一点余量，免得差零点几秒就要等到下一跳
const AUTO_SYNC_MS = 50000;
let syncing = null, syncAt = 0, quietSync = false; // syncing：正在跑的那一次同步
// 下一次同步把整个目录重新对一遍（不管版本号变没变）。用记号而不是直接清版本号：正在跑的那一次收尾时会把版本号写回去
function forceResync() { LS.set('forceSync', true); }
async function cloudSync(manual, pick = true) {
  const key = LS.get('syncKey', '');
  if (!key) { if (manual) askKey(); return; }
  if (syncing && Date.now() - syncAt < 180000) { // 有一次正在跑（跑了三分钟还没完的当它卡死了，不等它）
    if (!manual) return;
    $('#btnSync').textContent = '同步中…'; // 手动点的不能当没点过：等这一次跑完，自己再查一遍
    await syncing.catch(() => {});
    return cloudSync(manual, pick);
  }
  if (!manual && Date.now() - LS.get('lastAutoSync', 0) < AUTO_SYNC_MS) return;
  if (!manual) LS.set('lastAutoSync', Date.now()); // 自动的从开始试的时候算：连不上也是一分钟后再试，不会隔一次才试
  const run = runSync(key, manual, pick);
  syncing = run; syncAt = Date.now();
  try { await run; } finally { if (syncing === run) syncing = null; }
}
async function runSync(key, manual, pick) {
  quietSync = !manual;
  const btn = $('#btnSync'), jobs = [];
  const job = () => { const j = { on: true }; jobs.push(j); return j; }; // 每条路一个：这条路不走了，它还没下完的部分就不许再动按钮上的字
  if (manual) btn.textContent = '同步中…'; // 自动看的时候没有新的就不动按钮，免得每分钟闪一下
  if (LS.get('forceSync', false)) { localStorage.removeItem('forceSync'); LS.set('cloudVer', ''); LS.set('cloudAt', 0); }
  try {
    let done = false;
    const fast = await liveBase(manual);
    if (fast) {
      try { await syncFrom(fast, key, manual, pick, btn, job(), false); done = true; }
      catch (e) { if (e.message === '密钥不对') throw e; jobs.forEach((j) => { j.on = false; }); console.warn('快的那条路不通，改走网页托管', e); }
    }
    if (!done) await syncFrom(DATA, key, manual, pick, btn, job(), true);
  } catch (e) {
    console.warn(e);
    if (manual || e.message === '密钥不对') toast(e.message === '密钥不对' ? '同步失败：密钥不对，在「管理」里重新填' : '同步失败，检查一下网络');
  } finally { jobs.forEach((j) => { j.on = false; }); quietSync = false; btn.textContent = '同步'; }
}
// slow：这次走的是慢的那条路（网页托管），拿到的可能是几分钟前的
async function syncFrom(base, key, manual, pick, btn, job, slow) {
  const verUrl = base + 'ver.json' + (base === DATA ? '?' + Date.now() : '');
  let res = await fetch(verUrl, { cache: 'no-store' });
  if (!res.ok && base !== DATA) { await new Promise((r) => setTimeout(r, 1200)); res = await fetch(verUrl, { cache: 'no-store' }); }
  if (!res.ok) throw new Error('no-ver');
  const ver = await res.json();
  LS.set('lastAutoSync', Date.now());
  // 没问到最快那条路上的最新一版时要照实说，不能说「都是最新的」
  const upToDate = slow ? '没连上最快的那条路，书可能晚几分钟才更新' : '书都是最新的';
  // 手机上已经是这一版；或者手机上的更新（上次走快的路拿过新的，这次只连得上慢的）：都不用动
  if (ver.v === LS.get('cloudVer') || (ver.at || 0) < LS.get('cloudAt', 0)) {
    if (manual && pick && !askNewBooks(true)) toast(upToDate, slow ? 3000 : 1500); // 没有新内容，可是有还没决定的新书：照样问
    return;
  }
  if (job.on) btn.textContent = '同步中…';
  const lib = await syncByChapter(key, ver.v, btn, base, job); // 只下载改过的章
  const n = await importLibrary(lib, true);
  LS.set('cloudVer', ver.v); LS.set('cloudAt', ver.at || 0);
  const asking = pick && askNewBooks(manual);
  if (manual && !n && !asking && pick) toast(upToDate, slow ? 3000 : 1500);
  if (!R.book) { if (n) renderShelf(); } // 书架上没有东西变就不重画（重画要把每张封面再解一遍）
  else if (document.body.classList.contains('toc-open') && tocTab === 'notes') renderTocTab();
}
// 电脑上有还没决定要不要同步的新书：弹「同步哪些书」。返回弹了（或者记下了等会儿弹）没有。
// 自动同步时每本新书只弹一次（点了「以后再说」就不再每分钟弹）；手动点「同步」每次都问。
// 正在看书就先记着，回到书架再弹。记在手机里而不是内存里：APP 被系统重新载入也不会忘
function askNewBooks(manual) {
  const keys = LS.get('cloudBooks', []).filter((b) => !(b.key in choices())).map((b) => b.key);
  if (!keys.length) { localStorage.removeItem('pickPending'); return false; }
  const asked = LS.get('pickAsked', []);
  if (!manual && !LS.get('pickPending', false) && keys.every((k) => asked.includes(k))) return false;
  if (R.book) { LS.set('pickPending', true); return true; }
  localStorage.removeItem('pickPending'); LS.set('pickAsked', keys); // 真的弹出来了才算问过
  if (!document.body.classList.contains('pick-open')) openPick();
  return true;
}
$('#btnSync').onclick = () => cloudSync(true);

// 按章同步：拿目录 → 对出要的书里哪些章本地没有 → 只下载这些 → 拼成跟整包一样的格式交给 importLibrary
async function syncByChapter(key, v, btn, base = DATA, job = { on: true }) {
  const { idx, k } = await fetchIdx(key, v, base);
  await applyAliases(idx.aliases);
  if (idx.inbox) LS.set('inboxAck', idx.inbox); // 电脑收到了哪一版笔记、哪些处理过了
  LS.set('cloudBooks', idx.books.map((b) => ({ key: b.key, title: b.title, count: b.chapters.length })));
  const ch = choices();
  const todo = [], need = new Set();
  for (const b of idx.books) {
    if (ch[b.key] !== true) continue; // 没选同步的书，不下载
    const id = 'pc:' + b.key;
    const meta = await DB.get('books', id);
    if (meta && meta.h === b.h) continue; // 没变
    const old = meta ? (((await DB.get('content', id)) || {}).chapters || []) : [];
    const have = new Map();
    for (const c of old) have.set(c.f || await partId(k, c), c);
    for (const c of b.chapters) if (!have.has(c.f)) need.add(c.f);
    let coverOk = true;
    if (b.cover) { const cv = await DB.get('covers', id); coverOk = !!(cv && cv.pcId === b.cover); if (!coverOk) need.add(b.cover); }
    todo.push({ b, have, coverOk, old });
  }
  const got = new Map(), list = [...need];
  let done = 0;
  if (list.length && job.on) btn.textContent = `同步中 0/${list.length}`;
  await pool(list, 6, async (f) => { got.set(f, await fetchPart(k, f, base)); done++; if (job.on) btn.textContent = `同步中 ${done}/${list.length}`; });
  const books = todo.map(({ b, have, coverOk, old }) => ({
    key: b.key, title: b.title, h: b.h, oc: old, // oc：手机上原来的各章，交给 importLibrary 对照，不用再读一遍
    chapters: b.chapters.map((c) => ({ t: c.t, v: c.v, x: have.has(c.f) ? have.get(c.f).x : JSON.parse(got.get(c.f)).x, f: c.f })),
    cover: !b.cover ? null : coverOk ? undefined : got.get(b.cover), // undefined = 封面没变，不动它
    coverId: b.cover || null,
  }));
  return { books, excluded: idx.excluded || [], aliases: idx.aliases || {}, exportedAt: idx.exportedAt };
}

function askKey() {
  const dlg = $('#keyDlg'), inp = $('#keyInput');
  inp.value = LS.get('syncKey', '');
  document.body.classList.add('key-open');
  setTimeout(() => inp.focus(), 100);
  $('#keyCancel').onclick = () => document.body.classList.remove('key-open');
  $('#keyOk').onclick = async () => {
    const k = inp.value.trim();
    if (normKey(k).length < 10) { toast('密钥不完整'); return; }
    LS.set('syncKey', k); forceResync();
    document.body.classList.remove('key-open');
    updateSyncBtn();
    await cloudSync(true);
  };
}
function updateSyncBtn() { $('#btnSync').hidden = !LS.get('syncKey', ''); }

/* ---------- 书架 ---------- */
function coverStyle(title) {
  let h = 0;
  for (const c of title) h = (h * 31 + c.codePointAt(0)) % 360;
  return `background: linear-gradient(160deg, hsl(${h} 38% 42%), hsl(${(h + 30) % 360} 45% 26%))`;
}
const progOf = (id) => LS.get('prog:' + id, null);
// 进度按章名认：电脑上删章、插章后，还是回到原来那一章
function progIndex(p, chapters) {
  if (!p) return 0;
  if (p.t && (chapters[p.c] || {}).t !== p.t) { const i = chapters.findIndex((c) => c.t === p.t); if (i >= 0) return i; }
  return clamp(p.c || 0, 0, Math.max(0, chapters.length - 1));
}

// 书架排列方式
const SORTS = { recent: '最近读的在前', updated: '最近更新的在前', title: '按书名', manual: '自己排' };
const shelfSort = () => { const v = LS.get('shelfSort', 'recent'); return SORTS[v] ? v : 'recent'; };
function sortBooks(books) {
  const mode = shelfSort();
  if (mode === 'updated') books.sort((a, b) => (b.newAt || b.updatedAt || b.addedAt || 0) - (a.newAt || a.updatedAt || a.addedAt || 0));
  else if (mode === 'title') books.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'));
  else if (mode === 'manual') {
    const order = LS.get('shelfOrder', []);
    const at = (b) => { const i = order.indexOf(b.id); return i < 0 ? 1e9 : i; }; // 新来的书排在最后
    books.sort((a, b) => at(a) - at(b) || (b.addedAt || 0) - (a.addedAt || 0));
  } else {
    const key = (b) => { const p = progOf(b.id); return p ? [1, p.at] : [0, b.addedAt]; };
    books.sort((a, b) => { const x = key(a), y = key(b); return y[0] - x[0] || y[1] - x[1]; });
  }
  return books;
}
async function chooseSort() {
  const cur = shelfSort();
  const v = await sheet('书架怎么排', Object.entries(SORTS).map(([k, name]) => ({ label: (k === cur ? '✓ ' : '') + name, value: k })));
  if (!v) return;
  if (v === 'manual') LS.set('shelfOrder', $$('#books .book').map((x) => x.dataset.id)); // 从现在的顺序开始排
  LS.set('shelfSort', v);
  await renderShelf();
  if (v === 'manual') { setManaging(true); toast('点书下面的 ◀ ▶ 调顺序，调好点「完成」', 3500); }
  else toast('书架：' + SORTS[v]);
}
function moveBook(id, d) {
  const ids = $$('#books .book').map((x) => x.dataset.id); // 现在屏幕上的顺序
  const i = ids.indexOf(id), j = i + d;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  LS.set('shelfOrder', ids);
  renderShelf();
}

async function renderShelf() {
  const books = sortBooks(await DB.all('books'));
  $('#shelf').classList.toggle('manual', shelfSort() === 'manual');
  $('#empty').hidden = books.length > 0;
  $('#emptyBtn').textContent = LS.get('syncKey', '') ? '选择要同步的书' : '填同步密钥，拿电脑上的书';
  const covers = Object.fromEntries((await DB.all('covers')).map((c) => [c.id, c.phone || c.pc]));
  $('#books').innerHTML = books.map((b) => {
    const p = progOf(b.id);
    const dc = doneCount(b.id, b.tl);
    const unread = dc !== null ? Math.max(0, b.count - dc) : p ? Math.max(0, b.count - p.c - (p.r >= DONE ? 1 : 0)) : b.count;
    const txt = unread ? `${unread} 章未读` : '已读完';
    const dot = b.upd && b.upd.length ? '<i class="dot"></i>' : '';
    return `<div class="book" data-id="${esc(b.id)}">
      ${covers[b.id] ? `<div class="cover img" style="background-image:url(${esc(covers[b.id])})">${dot}</div>`
        : `<div class="cover" style="${coverStyle(b.title)}">${dot}<div class="ct ${b.title.length > 9 ? 'xl' : b.title.length > 6 ? 'l' : ''}">${esc(b.title.slice(0, 16))}</div>
      <div class="cs">${b.source === 'pc' ? '我的书' : ''}</div></div>`}
      <div class="name">${esc(b.title)}</div><div class="prog${unread && p ? ' unread' : ''}">${txt}</div>
      <div class="mv"><button data-mv="-1" aria-label="往前移">◀</button><button data-mv="1" aria-label="往后移">▶</button></div>
      <button class="del" data-del="${esc(b.id)}">×</button></div>`;
  }).join('');
  const last = books.filter((b) => progOf(b.id)).sort((a, b) => progOf(b.id).at - progOf(a.id).at)[0]; // 最近读的那本
  const rc = $('#recent');
  if (last) {
    const p = progOf(last.id);
    let ct = p.t; // 进度里记了章名，不用把整本书读出来
    if (!ct) { const c = await DB.get('content', last.id); ct = c && c.chapters[p.c] ? c.chapters[p.c].t : ''; }
    const ldc = doneCount(last.id, last.tl);
    const left = ldc !== null ? Math.max(0, last.count - ldc) : Math.max(0, last.count - p.c - (p.r >= DONE ? 1 : 0));
    rc.innerHTML = `<div class="lbl">继续阅读</div><div class="t">${esc(last.title)}</div><div class="c">${esc(ct)}${left ? ` · 还有 ${left} 章未读` : ''}</div>`;
    rc.dataset.id = last.id; rc.hidden = false;
  } else rc.hidden = true;
}

$('#recent').onclick = (e) => openBook(e.currentTarget.dataset.id);

/* 底部弹出菜单（不用系统 confirm，手机主屏 APP 里更可靠） */
function sheet(title, items) {
  return new Promise((done) => {
    const box = $('#sheet');
    box.querySelector('.sheet-title').textContent = title;
    const list = box.querySelector('.sheet-list');
    list.innerHTML = items.map((it, i) => `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${esc(it.label)}</button>`).join('');
    const close = (v) => { document.body.classList.remove('sheet-open'); box.onclick = null; done(v); };
    box.onclick = (e) => {
      const b = e.target.closest('button[data-i]');
      if (b) close(items[+b.dataset.i].value);
      else if (e.target.closest('.sheet-cancel') || e.target === box) close(null);
    };
    document.body.classList.add('sheet-open');
  });
}

/* ---------- 封面 ----------
   covers 表：{ id, pc: 电脑带来的, phone: 手机上换的 }，显示时手机的优先 */
async function setCover(id, field, data) {
  const c = (await DB.get('covers', id)) || { id };
  if (data) c[field] = data; else delete c[field];
  if (c.pc || c.phone) await DB.put('covers', c); else await DB.del('covers', id);
}
// 电脑同步来的封面，返回有没有变
async function syncPcCover(id, data, pcId) {
  if (data === undefined) return false; // 按章同步时：封面没变
  const c = await DB.get('covers', id);
  if ((c && c.pc) === (data || undefined)) return false;
  await setCover(id, 'pc', data);
  if (data && pcId) { const c2 = await DB.get('covers', id); if (c2) { c2.pcId = pcId; await DB.put('covers', c2); } }
  return !(c && c.phone); // 手机上自己换过的，就看不出变化
}
async function makeCover(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const W = 600, H = 800, ratio = W / H;
    let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
    if (sw / sh > ratio) { const nw = sh * ratio; sx = (sw - nw) / 2; sw = nw; }
    else { const nh = sw / ratio; sy = (sh - nh) / 2; sh = nh; }
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    cv.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
    return cv.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

/* 书下方的小菜单（长按书本）。
   iPhone 的选图菜单总是在手指点的地方弹出，所以「换封面」直接做成这里的选文件按钮，
   选图菜单就会出现在书的下方。 */
function popMenu(anchor, title, items) {
  return new Promise((done) => {
    const mask = $('#popMask'), menu = $('#popMenu');
    menu.innerHTML = `<div class="pm-title">${esc(title)}</div>` + items.map((it, i) => it.file
      ? `<label class="pm-item" data-i="${i}">${esc(it.label)}<input type="file" accept="image/*" hidden></label>`
      : `<button class="pm-item${it.danger ? ' danger' : ''}" data-i="${i}">${esc(it.label)}</button>`).join('');
    let finished = false;
    const finish = (v) => {
      if (finished) return; finished = true;
      document.body.classList.remove('pop-open');
      if (anchor) anchor.classList.remove('lift');
      menu.classList.remove('picking');
      mask.onclick = null; menu.onclick = null; $('#shelf').onscroll = null;
      done(v);
    };
    menu.onclick = (e) => { const b = e.target.closest('button.pm-item'); if (b) finish({ value: items[+b.dataset.i].value }); };
    menu.querySelectorAll('input[type=file]').forEach((inp) => {
      const it = items[+inp.parentElement.dataset.i];
      inp.addEventListener('change', () => finish(inp.files[0] ? { value: it.value, file: inp.files[0] } : null));
      inp.addEventListener('cancel', () => finish(null));
      inp.parentElement.addEventListener('click', () => menu.classList.add('picking'));
    });
    mask.onclick = () => finish(null);
    $('#shelf').onscroll = () => finish(null);
    // 摆在书的正下方；下面放不下就放上面
    menu.classList.remove('picking');
    document.body.classList.add('pop-open');
    if (anchor) anchor.classList.add('lift');
    const r = anchor ? (anchor.querySelector('.cover') || anchor).getBoundingClientRect() : null;
    const vw = innerWidth, vh = innerHeight, mw = Math.min(240, vw - 24);
    menu.style.width = mw + 'px';
    const mh = menu.offsetHeight;
    let left = r ? r.left + r.width / 2 - mw / 2 : (vw - mw) / 2;
    left = clamp(left, 12, vw - mw - 12);
    let top = r ? r.bottom + 10 : (vh - mh) / 2;
    if (r && top + mh > vh - 24) top = r.top - 10 - mh;
    top = clamp(top, 24, Math.max(24, vh - mh - 24));
    menu.style.left = left + 'px'; menu.style.top = top + 'px';
    menu.classList.toggle('above', !!r && top < r.top);
  });
}

async function confirmDelete(b) {
  const pc = b.source === 'pc';
  const msg = pc ? `从书架删掉《${b.title}》？电脑更新了也不会再同步进来。想要回来，去「管理 → 选择同步哪些书」打开它。`
    : `从书架删掉《${b.title}》？阅读进度也会一起删。`;
  const ok = await sheet(msg, [{ label: '删除', value: 1, danger: true }]);
  if (!ok) return false;
  await DB.del('books', b.id); await DB.del('content', b.id);
  if (pc) setChoice(b.id.slice(3), false);
  else { for (const pre of ['prog:', 'pos:', 'marks:', 'notes:']) localStorage.removeItem(pre + b.id); await DB.del('covers', b.id); } // 导入的书是真的删：书签、笔记不留
  toast(`已删除《${b.title}》`);
  return true;
}
async function deleteBook(b) { if (await confirmDelete(b)) renderShelf(); }

function bookToTxt(title, chapters) {
  let out = title + '\n\n', vol = '';
  for (const ch of chapters) {
    if (ch.v && ch.v !== vol) { vol = ch.v; out += '\n' + vol + '\n\n'; }
    out += ch.t + '\n\n' + ch.x.trim() + '\n\n';
  }
  return out;
}

async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function exportBook(b) {
  const c = await DB.get('content', b.id);
  await shareFile(`${b.title}.txt`, bookToTxt(b.title, c.chapters), 'text/plain');
}

// 完整备份：书、阅读进度、每章读到哪、书签笔记、封面、排版设置。同步密钥不放进去。
const BACKUP_KEYS = ['settings', 'syncChoice', 'shelfSort', 'shelfOrder'];
const BACKUP_PREFIX = ['prog:', 'pos:', 'notes:', 'marks:'];
async function exportAll() {
  const books = await DB.all('books');
  if (!books.length) { toast('书架是空的'); return; }
  toast('正在打包备份…', 8000);
  const out = [];
  for (const b of books) out.push({ meta: b, chapters: ((await DB.get('content', b.id)) || {}).chapters || [] });
  const ls = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (BACKUP_KEYS.includes(k) || BACKUP_PREFIX.some((p) => k.startsWith(p))) ls[k] = localStorage.getItem(k);
  }
  const d = new Date();
  await shareFile(`书房备份_${d.getMonth() + 1}月${d.getDate()}日.json`,
    JSON.stringify({ format: 'shufang-backup', version: VERSION, exportedAt: Math.floor(d / 1000), books: out, covers: await DB.all('covers'), ls }), 'application/json');
}
async function restoreBackup(data) {
  const n = (data.books || []).length;
  const ok = await sheet(`恢复这份备份？里面有 ${n} 本书，连同阅读进度、书签笔记、封面和排版设置。书架上同一本书会换成备份里的版本。`, [{ label: '恢复', value: 1 }]);
  if (!ok) { toast('没有恢复', 1200); return; }
  for (const b of data.books || []) { await DB.put('books', b.meta); await DB.put('content', { id: b.meta.id, chapters: b.chapters }); }
  for (const c of data.covers || []) await DB.put('covers', c);
  for (const [k, v] of Object.entries(data.ls || {})) if (BACKUP_KEYS.includes(k) || BACKUP_PREFIX.some((p) => k.startsWith(p))) localStorage.setItem(k, v);
  Object.assign(settings, DEFAULTS, LS.get('settings', {})); applySettings();
  notesChanged();
  forceResync(); // 下次同步重新对一遍
  toast(`已恢复 ${n} 本书和阅读进度`, 3000);
}

async function bookMenu(id) {
  const b = await DB.get('books', id);
  if (!b) return;
  const items = [{ label: '阅读', value: 'read' }];
  if (b.upd && b.upd.length) items.push({ label: `去掉更新红点（${b.upd.length} 章有更新）`, value: 'seen' });
  const cv = await DB.get('covers', id);
  items.push({ label: '封面', value: 'cover', file: true });
  if (cv && cv.phone) items.push({ label: cv.pc ? '换回电脑上的封面' : '恢复默认封面', value: 'uncover' });
  items.push({ label: '导出 txt', value: 'export' }, { label: '删除', value: 'del', danger: true });
  const bookEl = $$('#books .book').find((x) => x.dataset.id === id);
  const res = await popMenu(bookEl, `《${b.title}》 · ${b.count} 章`, items);
  const act = res && res.value;
  if (act === 'cover') {
    try { await setCover(id, 'phone', await makeCover(res.file)); toast('封面换好了'); renderShelf(); }
    catch (err) { console.error(err); toast('这张图打不开，换一张试试'); }
  }
  if (act === 'uncover') { await setCover(id, 'phone', null); renderShelf(); }
  if (act === 'read') openBook(id);
  if (act === 'seen') { await clearUpd(b, b.upd.slice()); renderShelf(); }
  if (act === 'export') exportBook(b);
  if (act === 'del') deleteBook(b);
}

// 长按书本弹菜单（menuAt：刚弹过菜单，紧跟着的那次点击不算点书）
let pressT = null, menuAt = 0;
$('#books').addEventListener('touchstart', (e) => {
  const bk = e.target.closest('.book'); if (!bk) return;
  clearTimeout(pressT);
  pressT = setTimeout(() => { menuAt = Date.now(); if (navigator.vibrate) navigator.vibrate(10); bookMenu(bk.dataset.id); }, 450);
}, { passive: true });
['touchend', 'touchmove', 'touchcancel'].forEach((t) => $('#books').addEventListener(t, () => clearTimeout(pressT), { passive: true }));
$('#books').addEventListener('contextmenu', (e) => {
  const bk = e.target.closest('.book'); if (!bk) return;
  e.preventDefault();
  if (Date.now() - menuAt > 800) { menuAt = Date.now(); bookMenu(bk.dataset.id); }
});

$('#books').addEventListener('click', async (e) => {
  if (Date.now() - menuAt < 800) return;
  const mv = e.target.closest('[data-mv]');
  if (mv) { moveBook(mv.closest('.book').dataset.id, +mv.dataset.mv); return; }
  const del = e.target.closest('[data-del]');
  if (del) { const b = await DB.get('books', del.dataset.del); if (b) deleteBook(b); return; }
  const bk = e.target.closest('.book');
  if (!bk) return;
  if ($('#shelf').classList.contains('managing')) bookMenu(bk.dataset.id);
  else openBook(bk.dataset.id);
});
$('#btnManage').onclick = async () => {
  const hasKey = !!LS.get('syncKey', '');
  const items = [{ label: '编辑书架（点书删除或导出）', value: 'edit' }];
  if (hasKey) items.push({ label: '选择同步哪些书', value: 'pick' });
  items.push({ label: hasKey ? '同步密钥（已设置）' : '设置同步密钥', value: 'key' });
  items.push({ label: `书架排列：${SORTS[shelfSort()]}`, value: 'sort' });
  if (hasKey) items.push({ label: ghToken() ? '笔记自动送到电脑（已开）' : '笔记自动送到电脑', value: 'tok' });
  items.push({ label: '完整备份（书、进度、笔记、封面）', value: 'all' });
  items.push({ label: `检查更新（现在是 V${VERSION}）`, value: 'update' });
  const act = await sheet(`书架 · V${VERSION}`, items);
  if (act === 'update') checkUpdate(true);
  if (act === 'all') exportAll();
  if (act === 'sort') chooseSort();
  if (act === 'tok') askToken();
  if (act === 'edit') setManaging(true);
  if (act === 'key') askKey();
  if (act === 'pick') openPick();
};

// 选择同步哪些书：列出电脑上的书，每本一个开关
function renderPick(keep = {}) {
  const ch = choices();
  const list = LS.get('cloudBooks', []);
  const rows = list.map((b) => ({ ...b, isNew: !(b.key in ch), on: b.key in keep ? keep[b.key] : ch[b.key] === true }));
  rows.sort((x, y) => y.isNew - x.isNew);
  $('#pickList').innerHTML = rows.length ? rows.map((b) => `<label class="pickrow">
      <span class="pt">${esc(b.title)}${b.isNew ? '<em>新</em>' : ''}<small>${b.count} 章</small></span>
      <input type="checkbox" class="sw" data-k="${esc(b.key)}" ${b.on ? 'checked' : ''}></label>`).join('')
    : '<div class="pickempty">还没扫描到电脑上的书，点「重新扫描」</div>';
}
async function openPick() {
  if (!LS.get('cloudBooks', null)) await cloudSync(true, false);
  renderPick();
  document.body.classList.add('pick-open');
}
const pickState = () => Object.fromEntries($$('#pickList .sw').map((i) => [i.dataset.k, i.checked]));
$('#pickRescan').onclick = async () => {
  const keep = pickState();
  $('#pickRescan').textContent = '扫描中…';
  forceResync();
  await cloudSync(true, false);
  $('#pickRescan').textContent = '重新扫描';
  renderPick(keep);
};
$('#pickLater').onclick = () => document.body.classList.remove('pick-open');
$('#pickOk').onclick = async () => {
  const state = pickState();
  document.body.classList.remove('pick-open');
  const ch = choices(), removed = [];
  let needAdd = false;
  for (const [k, on] of Object.entries(state)) {
    ch[k] = on;
    const b = await DB.get('books', 'pc:' + k);
    if (!on && b) { await DB.del('books', b.id); await DB.del('content', b.id); removed.push(`《${b.title}》`); }
    if (on && !b) needAdd = true;
  }
  LS.set('syncChoice', ch);
  if (needAdd) { forceResync(); await cloudSync(true, false); }
  if (removed.length) setTimeout(() => toast(`${removed.join('、')} 已移出书架，进度留着`, 3000), needAdd ? 3600 : 0);
  else if (!needAdd) toast('已保存');
  renderShelf();
};

$('#emptyBtn').onclick = () => (LS.get('syncKey', '') ? openPick() : askKey());

function setManaging(on) {
  $('#shelf').classList.toggle('managing', on);
  $('#btnDone').hidden = !on; $('#btnManage').hidden = on;
}
$('#btnDone').onclick = () => setManaging(false);

/* ---------- 阅读 ---------- */
const R = { book: null, chapters: [], c: 0 };
const scroller = $('#scroller');

function chapterHtml(ch) {
  const out = [];
  for (let line of ch.x.split('\n')) {
    line = line.replace(/^[\s　]+|[\s　]+$/g, '');
    if (!line) continue;
    if (/^([-*_]\s*){3,}$|^[*＊※◇◆○●☆★·]+(\s*[*＊※◇◆○●☆★·]+)*$/.test(line)) { out.push('<p class="sep">＊　＊　＊</p>'); continue; }
    line = line.replace(/^#+\s*/, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1');
    out.push(`<p>${esc(line)}</p>`);
  }
  return out.join('');
}

const flowScroll = () => settings.flow === 'scroll'; // 上下连着读
const secEl = (i) => $(`#content .chap[data-i="${i}"]`);
const secs = () => $$('#content .chap');

function secHtml(i) {
  const ch = R.chapters[i], last = i >= R.chapters.length - 1;
  const end = last ? '<div class="end"><div class="done">— 已读到最后一章 —</div></div>'
    : flowScroll() ? '' : '<div class="end"><button class="endNext">下一章</button></div>';
  return `<section class="chap" data-i="${i}">${ch.v ? `<div class="vol">${esc(ch.v)}</div>` : ''}<h2>${esc(ch.t)}</h2>${chapterHtml(ch)}${end}</section>`;
}

// 重画之前记下屏幕最上面那一段；重画之后把它放回原来的高度。正文变长变短、前面插了字，眼前这一段都不动。
// 以前只按「读到百分之几」放回去：正在跟着读的章后面又写了一截，就会被带到新的结尾，中间那截直接跳过去了
function topAnchor() {
  const sec = secEl(R.c);
  if (!sec) return null;
  const top = scroller.getBoundingClientRect().top, ps = [...sec.querySelectorAll('p')];
  for (let i = 0; i < ps.length; i++) {
    const r = ps[i].getBoundingClientRect();
    if (r.bottom > top + 1) return { i, text: ps[i].textContent, prev: i ? ps[i - 1].textContent : '', off: r.top - top };
  }
  return ps.length ? { i: ps.length - 1, text: ps[ps.length - 1].textContent, prev: '', off: ps[ps.length - 1].getBoundingClientRect().top - top } : null;
}
function restoreAnchor(a) {
  const sec = a && secEl(R.c);
  if (!sec) return false;
  const ps = [...sec.querySelectorAll('p')];
  let at = -1;
  ps.forEach((p, i) => { if (p.textContent === a.text && (at < 0 || Math.abs(i - a.i) < Math.abs(at - a.i))) at = i; }); // 一样的段落有好几段，认离原来位置最近的
  if (at < 0 && a.prev) { const j = ps.findIndex((p) => p.textContent === a.prev); if (j >= 0 && j + 1 < ps.length) at = j + 1; } // 这一段自己被改了：认它的上一段
  if (at < 0) return false;
  scroller.scrollTop += ps[at].getBoundingClientRect().top - scroller.getBoundingClientRect().top - a.off;
  return true;
}
// 同步改了屏幕上的章、当时正选着字没重画：选完了（记笔记的窗口也关了）补画
function redrawStale() {
  if (!R.book || !R.stale) return;
  if (selActive() || document.body.classList.contains('note-open')) { setTimeout(redrawStale, 1500); return; }
  const a = topAnchor(), r = curRatio(), m = R.moved;
  renderChapter(r, a); R.moved = m;
}

// anchor：topAnchor() 记下的那一段。有它就把那一段放回原处，找不到才按比例
function renderChapter(ratio = 0, anchor) {
  R.moved = false; R.stale = false;
  $('#content').innerHTML = secHtml(R.c);
  markNoted();
  $('#readTitle').textContent = R.book.title;
  setCur(R.c, true);
  requestAnimationFrame(() => {
    if (!restoreAnchor(anchor)) setRatio(ratio);
    updateInfo(); saveProgress();
    fillDown(); fillUp();
  });
}

// 当前章变了：底部章名、滑条、更新红点
function setCur(i, force) {
  if (!force && i === R.c) return;
  R.c = i;
  $('#infoChap').textContent = R.chapters[i].t;
  $('#chapSlider').max = R.chapters.length - 1;
  $('#chapSlider').value = i;
  clearUpd(R.book, [R.chapters[i].t]);
}

// 连着读：快到底就把下一章接在后面
function fillDown() {
  if (!flowScroll() || !R.book) return;
  for (let k = 0; k < 3; k++) {
    const all = secs(), lastI = +all[all.length - 1].dataset.i;
    if (lastI >= R.chapters.length - 1) return;
    if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > scroller.clientHeight * 2) return;
    $('#content').insertAdjacentHTML('beforeend', secHtml(lastI + 1));
    markNoted();
  }
}
// 连着读：快到顶就把上一章接在前面（停下来再接，免得滚动时跳）
function fillUp() {
  if (!flowScroll() || !R.book) return;
  const first = secs()[0], firstI = +first.dataset.i;
  if (firstI <= 0 || scroller.scrollTop > scroller.clientHeight) return;
  const before = scroller.scrollHeight;
  $('#content').insertAdjacentHTML('afterbegin', secHtml(firstI - 1));
  markNoted();
  scroller.scrollTop += scroller.scrollHeight - before;
}
// 连着读：离当前章太远的章拿掉，页面不会越来越长
function trimFar() {
  if (!flowScroll()) return;
  for (const s of secs()) {
    const i = +s.dataset.i;
    if (i > R.c + 3) s.remove();
    else if (i < R.c - 2) { const h = s.offsetHeight; s.remove(); scroller.scrollTop -= h; }
  }
}
// 连着读：屏幕上方四分之一处是哪一章，就算读到哪一章
function trackCur() {
  const probe = scroller.scrollTop + scroller.clientHeight * 0.25;
  let cur = null;
  for (const s of secs()) { if (s.offsetTop <= probe) cur = s; else break; }
  if (!cur) return;
  const ni = +cur.dataset.i;
  if (ni > R.c && R.moved) recordPos(R.c, 1);
  setCur(ni);
}

// 红点以前按「第几章」记，转成章名
function updTitles(upd, chapters) {
  return (upd || []).map((u) => (typeof u === 'number' ? (chapters[u] || {}).t : u)).filter(Boolean);
}
// 有红点的章当成没读：「读完」拿掉；读到一半的保留位置
// scale：这次变长变短了的章（章名 → 旧字数 ÷ 新字数）。读到的位置按字数折算，还是落在原来那段字上；
// 读完的章后面又接着写了，就停在原来的结尾，不会被带到新的结尾。没变长短的照旧：读完的回到章首，读到一半的不动
function markUnread(id, titles, scale) {
  const pos = getPos(id), dotted = new Set(titles);
  if (pos) {
    let changed = false;
    for (const t of new Set([...titles, ...(scale ? scale.keys() : [])])) {
      const e = pos[t];
      if (!e) continue;
      const k = scale && scale.get(t);
      const r = k ? clamp((e[1] && e[0] >= DONE ? 1 : e[0]) * k, 0, 1) : dotted.has(t) && e[1] ? 0 : e[0];
      pos[t] = [Math.round(r * 1000) / 1000, dotted.has(t) ? 0 : e[1]];
      changed = true;
    }
    if (changed) LS.set('pos:' + id, pos);
  }
  if (!scale || !scale.size) return;
  const p = progOf(id);
  if (p && p.t && scale.has(p.t)) LS.set('prog:' + id, { ...p, r: clamp((p.r || 0) * scale.get(p.t), 0, 1) });
  const marks = LS.get('marks:' + id, null);
  if (marks && marks.some((m) => scale.has(m.t))) LS.set('marks:' + id, marks.map((m) => (scale.has(m.t) ? { ...m, r: Math.round(clamp(m.r * scale.get(m.t), 0, 1) * 1000) / 1000 } : m)));
}
// 电脑上只改了章名、重排了章号（正文没变）：back 是 旧章名 → 新章名。读过的记录、进度、书签、笔记都跟着新名字走
function followRenames(id, back) {
  const pos = getPos(id);
  if (pos) {
    let changed = false;
    for (const [o, n] of back) if (pos[o] && !pos[n]) { pos[n] = pos[o]; delete pos[o]; changed = true; }
    if (changed) LS.set('pos:' + id, pos);
  }
  const p = progOf(id);
  if (p && p.t && back.has(p.t)) LS.set('prog:' + id, { ...p, t: back.get(p.t) });
  const marks = LS.get('marks:' + id, null);
  if (marks && marks.some((m) => back.has(m.t))) LS.set('marks:' + id, marks.map((m) => (back.has(m.t) ? { ...m, t: back.get(m.t) } : m)));
  const notes = LS.get('notes:' + id, null);
  if (notes && notes.some((n) => back.has(n.t))) {
    // 笔记的编号本来是连章名一起算的：先把编号定住再改章名，电脑上「处理过」的记号才对得上
    LS.set('notes:' + id, notes.map((n) => (back.has(n.t) ? { ...n, u: noteUid(n), t: back.get(n.t) } : n)));
    notesChanged();
  }
}
// V15.6.2 一次性修正：红点转成章名；有红点却被标成「读完」的章改回没读
async function fixDots() {
  if (LS.get('dotFix1', false)) return;
  for (const b of await DB.all('books')) {
    if (!b.upd || !b.upd.length) continue;
    const c = await DB.get('content', b.id);
    const titles = updTitles(b.upd, (c && c.chapters) || []);
    b.upd = titles; await DB.put('books', b);
    markUnread(b.id, titles);
  }
  LS.set('dotFix1', true);
}

/* 一本书在电脑上整本重写了：手机上的阅读记录都指着已经不存在的章。
   进度回到第一章开头（留着上次读的时间，书在书架上的位置不变）、「读过哪些章」和书签清空；笔记是用户写的字，不替他删 */
function resetReading(id, firstTitle) {
  const p = progOf(id);
  if (p) LS.set('prog:' + id, { c: 0, t: firstTitle, r: 0, at: p.at || Date.now() });
  if (getPos(id)) LS.set('pos:' + id, {});
  localStorage.removeItem('marks:' + id);
}
// V16.2.1 补救：换成新版的那次同步如果是旧版 APP 做的，进度没清。
// 每本书查一次（查过的记 j）：读过的章有 3 章以上、却一章都不在书里了，就照整本重写处理
// V16.5.0 顺带给以前存的书补上章名单（tl），书架算「几章未读」要用
async function fixStale() {
  for (const b of await DB.all('books')) {
    const check = b.source === 'pc' && !b.j;
    if (!check && b.tl) continue;
    const chapters = ((await DB.get('content', b.id)) || {}).chapters || [];
    const pos = getPos(b.id), p = progOf(b.id);
    if (check && pos && p && chapters.length) {
      const has = new Set(chapters.map((c) => c.t)), keys = Object.keys(pos);
      if (keys.length >= 3 && !keys.some((t) => has.has(t)) && !(p.t && has.has(p.t))) resetReading(b.id, chapters[0].t);
    }
    if (b.source === 'pc') b.j = 1;
    b.tl = chapters.map((c) => c.t);
    await DB.put('books', b);
  }
}

async function clearUpd(book, idx) {
  if (!book || !book.upd || !book.upd.some((i) => idx.includes(i))) return;
  book.upd = book.upd.filter((i) => !idx.includes(i));
  const m = await DB.get('books', book.id);
  if (m) { m.upd = (m.upd || []).filter((i) => !idx.includes(i)); await DB.put('books', m); }
}

// 当前章在页面里占的滚动范围：从这章开头到下一章开头（最后一章就到底）
function secSpan(i) {
  const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const s = secEl(i);
  if (!s) return { a: 0, b: max };
  const a = s.previousElementSibling ? s.offsetTop : 0;
  const b = s.nextElementSibling ? Math.min(s.nextElementSibling.offsetTop, max) : max;
  return { a, b };
}
// 这一章读到几成
function curRatio() {
  const { a, b } = secSpan(R.c);
  return b > a ? clamp((scroller.scrollTop - a) / (b - a), 0, 1) : 0;
}
function setRatio(r) {
  const { a, b } = secSpan(R.c);
  scroller.scrollTop = a + r * Math.max(0, b - a);
}
function updateInfo() {
  $('#infoPct').textContent = `${R.c + 1}/${R.chapters.length} 章 · ${Math.round(curRatio() * 100)}%`;
}
function saveProgress() {
  if (!R.book) return;
  const r = curRatio();
  LS.set('prog:' + R.book.id, { c: R.c, t: (R.chapters[R.c] || {}).t, r, at: Date.now() });
  if (R.moved) recordPos(R.c, r); // 真的读过（滑过、翻过页）才记；单纯跳进跳出不算
}

/* 每章各自记住读到哪里：pos:<书> = { 章名: [最后读到的比例, 读完过没有] }
   跳着看时，回到某一章就接着上次的地方；读完的章再点进去从章首开始，重读时进度跟着更新。
   「读完过没有」只用来算书架上几章未读，重读不会让它变回未读 */
const DONE = 0.97;
const getPos = (id) => LS.get('pos:' + id, null);
function ensurePos(book, chapters) {
  let pos = getPos(book.id);
  if (!pos) { // 第一次用：照旧的进度推出来，之前的章都算读完
    pos = {};
    const p = progOf(book.id);
    if (p) chapters.forEach((c, i) => { if (i < p.c) pos[c.t] = [1, 1]; else if (i === p.c) pos[c.t] = [p.r, p.r >= DONE ? 1 : 0]; });
    LS.set('pos:' + book.id, pos);
  }
  return pos;
}
function recordPos(i, r) {
  if (!R.book || !R.chapters[i]) return;
  const pos = ensurePos(R.book, R.chapters);
  const t = R.chapters[i].t, old = pos[t] || [0, 0];
  const nr = Math.round(r * 1000) / 1000;
  const nd = old[1] || (r >= DONE ? 1 : 0);
  if (nr === old[0] && nd === old[1]) return;
  pos[t] = [nr, nd];
  LS.set('pos:' + R.book.id, pos);
}
function resumeRatio(i) {
  const e = (getPos(R.book.id) || {})[R.chapters[i].t];
  return e && e[0] < DONE ? e[0] : 0;
}
// 读完了几章（没有记录就返回 null，用旧算法）
// titles：书里现在有的章名（书的信息里的 tl）。改过名、删掉了的章留下的旧记录不算数，不然「几章未读」会少算
function doneCount(id, titles) {
  const pos = getPos(id);
  if (!pos) return null;
  const has = titles && new Set(titles);
  return Object.entries(pos).filter(([t, v]) => v[1] && (!has || has.has(t))).length;
}
let saveT;
scroller.addEventListener('scroll', () => {
  if (flowScroll() && R.book) { trackCur(); fillDown(); }
  updateInfo();
  clearTimeout(saveT);
  saveT = setTimeout(() => { if (!R.book) return; saveProgress(); fillUp(); trimFar(); }, 150);
}, { passive: true });
['touchmove', 'wheel'].forEach((t) => scroller.addEventListener(t, () => { R.moved = true; }, { passive: true }));
// 「下一章」按钮（左右滑动模式时每章末尾才有）
$('#content').addEventListener('click', (e) => {
  const b = e.target.closest('.endNext'); if (!b) return;
  e.stopPropagation(); goChapter(+b.closest('.chap').dataset.i + 1);
});

function goChapter(i, ratio) {
  if (i < 0 || i >= R.chapters.length) { toast(i < 0 ? '已经是第一章' : '已经是最后一章'); return; }
  saveProgress(); // 先记下正在读的这一章读到哪
  R.c = i; renderChapter(ratio === undefined ? resumeRatio(i) : ratio);
  if (TTS.on && !TTS.auto) ttsFollow(i); // 听书时自己换了章：从新的这章接着读
}

async function openBook(id) {
  const book = await DB.get('books', id);
  const c = await DB.get('content', id);
  if (!book || !c) { toast('这本书打不开了'); return; }
  R.book = book; R.chapters = c.chapters;
  ensurePos(book, c.chapters);
  const p = progOf(id) || { c: 0, r: 0 };
  R.c = progIndex(p, R.chapters);
  $('#shelf').classList.remove('active');
  $('#reader').classList.add('active');
  document.body.classList.remove('menu-on');
  renderChapter(p.r);
  history.pushState({ reader: 1 }, '');
  if (!LS.get('swipeHint', false)) { LS.set('swipeHint', true); setTimeout(() => toast(flowScroll() ? '小提示：读到章末继续往下滚，会接着读下一章' : '小提示：左右滑动可以换章', 3000), 600); }
}
function closeBook() {
  ttsStop();
  saveProgress();
  R.book = null;
  closeToc(); closePanel();
  $('#reader').classList.remove('active');
  $('#shelf').classList.add('active');
  document.body.classList.remove('menu-on');
  renderShelf();
  if (LS.get('pickPending', false)) askNewBooks(false);
}
$('#btnBack').onclick = () => { if (history.state && history.state.reader) history.back(); else closeBook(); };
window.addEventListener('popstate', () => { if (R.book) closeBook(); });

// 左右滑动换章：手指往左滑 = 下一章，往右滑 = 上一章（都从章首读起）
let swipe = null;
scroller.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1) { swipe = null; return; }
  const t = e.touches[0];
  swipe = { x: t.clientX, y: t.clientY, at: Date.now() };
}, { passive: true });
scroller.addEventListener('touchend', (e) => {
  if (!swipe) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - swipe.x, dy = t.clientY - swipe.y, dt = Date.now() - swipe.at;
  swipe = null;
  const busy = selActive() || ['menu-on', 'panel-open', 'toc-open', 'sheet-open', 'note-open'].some((c) => document.body.classList.contains(c));
  if (busy || flowScroll() || dt > 700 || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
  const next = dx < 0;
  const to = R.c + (next ? 1 : -1);
  if (to < 0 || to >= R.chapters.length) { toast(next ? '已经是最后一章' : '已经是第一章'); return; }
  goChapter(to);
  const c = $('#content');
  c.classList.remove('slide-next', 'slide-prev'); void c.offsetWidth;
  c.classList.add(next ? 'slide-next' : 'slide-prev');
}, { passive: true });
scroller.addEventListener('touchcancel', () => { swipe = null; }, { passive: true });

// 点按：左三分之一上翻，右三分之一下翻，中间呼出菜单
scroller.addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  if (selActive()) { const sel = document.getSelection(); if (sel) sel.removeAllRanges(); return; }
  if (document.body.classList.contains('panel-open')) { closePanel(); return; }
  if (document.body.classList.contains('menu-on')) { document.body.classList.remove('menu-on'); return; }
  const x = e.clientX / window.innerWidth;
  if (settings.mode === 'tap' && (x < 0.33 || x > 0.67)) {
    R.moved = true;
    const step = scroller.clientHeight - settings.fs * settings.lh * 1.5;
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (x > 0.67) {
      if (scroller.scrollTop >= max - 2) goChapter(R.c + 1);
      else scroller.scrollTop = Math.min(max, scroller.scrollTop + step);
    } else {
      if (flowScroll()) fillUp();
      if (scroller.scrollTop <= 2) { if (R.c > 0) goChapter(R.c - 1, 1); }
      else scroller.scrollTop = Math.max(0, scroller.scrollTop - step);
    }
    return;
  }
  document.body.classList.add('menu-on');
});

$('#btnPrev').onclick = () => goChapter(R.c - 1);
$('#btnNext').onclick = () => goChapter(R.c + 1);
$('#chapSlider').oninput = (e) => { $('#infoChap').textContent = R.chapters[+e.target.value].t; };
$('#chapSlider').onchange = (e) => goChapter(+e.target.value);

// 设置面板里的控件随设置刷新
function syncPanel() {
  $('#fsVal').textContent = settings.fs;
  const set = (id, v, txt) => { $(id).value = v; const t = $('#v' + id.slice(2)); if (t) t.textContent = txt; };
  set('#sLh', settings.lh, settings.lh.toFixed(2));
  set('#sPg', settings.pg, settings.pg.toFixed(1));
  set('#sLs', settings.ls, settings.ls.toFixed(2));
  set('#sPad', settings.pad, settings.pad);
  $('#sBright').value = settings.bright;
  $('#sWarm').checked = settings.warm;
  $('#sWarmLv').value = settings.warmLv; $('#sWarmLv').disabled = !settings.warm;
  $('#sAuto').checked = settings.auto;
  $('#fontList').innerHTML = FONTS.map((f) => `<button data-f="${f.id}" class="${f.id === settings.font ? 'on' : ''}" style='font-family:${f.css}'>${f.name}</button>`).join('');
  $('#enList').innerHTML = EN_FONTS.map((f) => `<button data-en="${f.id}" class="${f.id === settings.en ? 'on' : ''}" style='font-family:${f.g ? `"EN-${f.id}", ` : ''}-apple-system, sans-serif'>${f.name}</button>`).join('');
  $('#themeList').innerHTML = THEMES.map((t) => `<button data-t="${t.id}" class="${t.id === settings.theme ? 'on' : ''}" style="background:${t.c}"><span>${t.name}</span></button>`).join('');
  $$('.seg button[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === settings.mode));
  $$('.seg button[data-flow]').forEach((b) => b.classList.toggle('on', b.dataset.flow === settings.flow));
  const dark = isDark(effTheme());
  $('#tNightIco').textContent = dark ? '☀' : '☾';
  $('#tNightTxt').textContent = dark ? '日间' : '夜间';
}

function keepRatio(fn) { const r = curRatio(); fn(); requestAnimationFrame(() => setRatio(r)); }
const keepSave = (fn) => keepRatio(() => { fn(); saveSettings(); });
$$('[data-fs]').forEach((b) => b.onclick = () => keepSave(() => { settings.fs = clamp(settings.fs + +b.dataset.fs, 13, 34); }));
function bindRange(sel, key, layout) {
  $(sel).oninput = (e) => {
    const f = () => { settings[key] = parseFloat(e.target.value); saveSettings(); };
    if (layout) keepRatio(f); else f();
  };
}
bindRange('#sLh', 'lh', true); bindRange('#sPg', 'pg', true); bindRange('#sLs', 'ls', true); bindRange('#sPad', 'pad', true);
bindRange('#sBright', 'bright', false); bindRange('#sWarmLv', 'warmLv', false);
$('#sWarm').onchange = (e) => { settings.warm = e.target.checked; saveSettings(); };
$('#sAuto').onchange = (e) => { settings.auto = e.target.checked; saveSettings(); };
$('#fontList').onclick = (e) => {
  const b = e.target.closest('[data-f]'); if (!b) return;
  keepSave(() => { settings.font = b.dataset.f; });
};
$('#enList').onclick = (e) => {
  const b = e.target.closest('[data-en]'); if (!b) return;
  keepSave(() => { settings.en = b.dataset.en; });
};
$('#themeList').onclick = (e) => {
  const b = e.target.closest('[data-t]'); if (!b) return;
  settings.theme = b.dataset.t;
  if (!isDark(settings.theme)) settings.lastDay = settings.theme;
  saveSettings();
  if (settings.auto && darkMQ.matches && !isDark(settings.theme)) toast('手机现在是深色模式，跟随系统会先用夜间；要用这个背景，关掉「跟随系统」');
};
$$('.seg button[data-mode]').forEach((b) => b.onclick = () => {
  settings.mode = b.dataset.mode; saveSettings();
  toast(settings.mode === 'tap' ? '点屏幕左右两边翻页，中间呼出菜单' : '只用手指上下滑，点屏幕任何地方呼出菜单');
});
$$('.seg button[data-flow]').forEach((b) => b.onclick = () => {
  if (settings.flow === b.dataset.flow) return;
  const r = R.book ? curRatio() : 0;
  settings.flow = b.dataset.flow; saveSettings();
  if (R.book) renderChapter(r);
  toast(flowScroll() ? '读到章末继续往下滚，会接着读下一章' : '左滑下一章，右滑上一章');
});
$('#sReset').onclick = () => keepSave(() => Object.assign(settings, TYPE_DEFAULTS));

function openPanel(which) {
  document.body.classList.remove('menu-on');
  $('#pLight').hidden = which !== 'light';
  $('#pType').hidden = which !== 'type';
  if (which === 'type') { FONTS.forEach(loadFont); EN_FONTS.forEach(loadEnFont); } // 让字体按钮显示各自的字形
  document.body.classList.add('panel-open');
}
function closePanel() { document.body.classList.remove('panel-open'); }
$('#tLight').onclick = () => openPanel('light');
$('#tFont').onclick = () => openPanel('type');
$('#tToc').onclick = () => { document.body.classList.remove('menu-on'); openToc(); };
$('#tNight').onclick = () => {
  if (isDark(effTheme())) {
    if (isDark(settings.theme)) settings.theme = settings.lastDay || 'paper';
    if (settings.auto && darkMQ.matches) { settings.auto = false; toast('已关掉「跟随系统」，现在用日间'); }
  } else {
    if (!isDark(settings.theme)) settings.lastDay = settings.theme;
    settings.theme = 'night';
  }
  saveSettings();
};

$('#btnReadMore').onclick = async () => {
  const b = R.book;
  const act = await sheet(`《${b.title}》`, [
    { label: '导出 txt', value: 'export' },
    { label: '删除这本书', value: 'del', danger: true },
  ]);
  if (act === 'export') exportBook(b);
  if (act === 'del') {
    saveProgress();
    if (await confirmDelete(b)) { R.book = null; closeBook(); }
  }
};

/* ---------- 目录抽屉：目录 / 书签 / 笔记 / 搜索 ---------- */
let tocTab = 'toc';
const chapIndex = (t) => R.chapters.findIndex((c) => c.t === t);
function openToc() {
  $('#tocBook').textContent = R.book.title;
  saveProgress();
  tocTab = 'toc';
  renderTocTab();
  document.body.classList.add('toc-open');
  jumpToc();
}
function renderTocTab() {
  const n = { marks: getMarks().length, notes: getNotes().length };
  $$('#tocTabs button').forEach((b) => {
    b.classList.toggle('on', b.dataset.tab === tocTab);
    b.querySelector('i').textContent = n[b.dataset.tab] || '';
  });
  $('#tocJump').hidden = tocTab !== 'toc';
  $('#tocFind').hidden = tocTab !== 'find';
  const bar = $('#tocBar'); bar.hidden = true; bar.innerHTML = '';
  ({ toc: renderTocList, marks: renderMarks, notes: renderNotes, find: renderFind })[tocTab]();
  if (tocTab !== 'toc') $('#tocList').scrollTop = 0;
}
function renderTocList() {
  const pos = getPos(R.book.id) || {};
  let html = '', vol = null;
  R.chapters.forEach((ch, i) => {
    if (ch.v !== vol) { vol = ch.v; if (vol) html += `<li class="vol">${esc(vol)}</li>`; }
    const dotted = !!(R.book.upd && R.book.upd.includes(ch.t));
    const upd = dotted ? ' upd' : '';
    const e = dotted && pos[ch.t] && pos[ch.t][0] >= DONE ? null : pos[ch.t];
    const full = !!e && e[0] >= DONE;
    const tag = !e ? '' : full ? '100%' : `${Math.round(e[0] * 100)}%`;
    const cls = i === R.c ? 'cur' : full ? 'read' : '';
    html += `<li data-i="${i}" class="${cls}${upd}"><span class="tt">${esc(ch.t)}</span>${tag ? `<span class="tp${full ? '' : ' part'}">${tag}</span>` : ''}</li>`;
  });
  $('#tocList').innerHTML = html;
}

/* 书签：marks:<书> = [{ t 章名, r 这章的几成, q 那里的一句话, at }] */
const getMarks = () => (R.book ? LS.get('marks:' + R.book.id, []) : []);
function topText() { // 屏幕上方那一段的开头，给书签当提示
  const y = scroller.getBoundingClientRect().top + scroller.clientHeight * 0.3;
  for (const dy of [0, 40, -40, 90]) {
    const el = document.elementFromPoint(innerWidth / 2, y + dy);
    const p = el && el.closest('#content p, #content h2');
    if (p) return p.textContent.slice(0, 40);
  }
  return '';
}
function addMark() {
  const ch = R.chapters[R.c], r = curRatio(), list = getMarks();
  if (list.some((m) => m.t === ch.t && Math.abs(m.r - r) < 0.02)) { toast('这里已经有书签了'); return; }
  list.push({ t: ch.t, r: Math.round(r * 1000) / 1000, q: topText(), at: Date.now() });
  LS.set('marks:' + R.book.id, list);
  toast('已加书签，在目录的「书签」里');
}
function renderMarks() {
  const list = getMarks().map((m, i) => ({ ...m, i, ci: chapIndex(m.t) })).sort((x, y) => (x.ci - y.ci) || (x.r - y.r));
  $('#tocList').innerHTML = list.length ? list.map((m) => `<li class="item" data-mark="${m.i}">
      <div class="it"><b>${esc(m.t)}</b><span>${Math.round(m.r * 100)}%</span></div>${m.q ? `<div class="iq">${esc(m.q)}…</div>` : ''}
      <button class="idel" data-del-mark="1">删除</button></li>`).join('')
    : '<li class="tocempty">还没有书签。看书时点屏幕中间，再点右上角的 ☆ 就能加一个。</li>';
}

/* 笔记：notes:<书> = [{ t 章名, q 那一段开头 50 个字, k 这样的段落在这章里第几次出现, s 选中的那几个字（空 = 整段）,
                          n 写的话（可以空，只做记号）, ctx 短句的上一段, at }]
   长按选字交给手机自己（拷贝、查询、搜索网页都在系统菜单里）；选中之后屏幕下方出现「记一笔」「在书里搜」。 */
const getNotes = () => (R.book ? LS.get('notes:' + R.book.id, []) : []);
const saveNotes = (list) => { LS.set('notes:' + R.book.id, list); notesChanged(); };
const paraKey = (text) => text.slice(0, 50);
const noteId = (q, k) => q + '\u0001' + (k || 0);
const sameNote = (x, y) => x.t === y.t && x.q === y.q && (x.k || 0) === (y.k || 0) && (x.s || '') === (y.s || '');
// 同一章里一模一样的段落（比如好几句「好。」），靠「第几次出现」分开
function paraNth(p) {
  const q = paraKey(p.textContent);
  let n = 0;
  for (let x = p.previousElementSibling; x; x = x.previousElementSibling) if (x.tagName === 'P' && paraKey(x.textContent) === q) n++;
  return n;
}
// 有笔记的段落旁边画一道；记过的那几个字下面画波浪线
function markNoted() {
  const by = {};
  for (const n of getNotes()) {
    const m = (by[n.t] = by[n.t] || new Map()), id = noteId(n.q, n.k);
    m.set(id, [...(m.get(id) || []), n.s || '']);
  }
  for (const sec of secs()) {
    const map = by[(R.chapters[+sec.dataset.i] || {}).t], seen = {};
    sec.querySelectorAll('p').forEach((p) => {
      const text = p.textContent, q = paraKey(text), k = seen[q] = (seen[q] === undefined ? 0 : seen[q] + 1);
      const sels = map && map.get(noteId(q, k));
      p.classList.toggle('noted', !!sels);
      const spans = [];
      for (const x of sels || []) { const i = x ? text.indexOf(x) : -1; if (i >= 0) spans.push([i, i + x.length]); }
      if (!spans.length && !p.querySelector('u.ns')) return; // 这段不用动
      spans.sort((x, y) => x[0] - y[0]);
      let html = '', at = 0;
      for (const [from, to] of spans) { if (from < at) continue; html += esc(text.slice(at, from)) + '<u class="ns">' + esc(text.slice(from, to)) + '</u>'; at = to; }
      p.innerHTML = html + esc(text.slice(at));
    });
  }
}
// info：{ t, q, k, s, ctx, show }，show 是对话框里引用的那句
function openNote(info) {
  const old = getNotes().find((n) => sameNote(n, info));
  $('#noteQuote').textContent = info.show.length > 80 ? info.show.slice(0, 80) + '…' : info.show;
  $('#noteInput').value = old ? old.n : '';
  $('#noteDel').hidden = !old;
  document.body.classList.add('note-open');
  const close = () => { document.body.classList.remove('note-open'); $('#noteInput').blur(); };
  const refresh = () => { markNoted(); if (document.body.classList.contains('toc-open')) renderTocTab(); };
  $('#noteCancel').onclick = close;
  $('#noteDel').onclick = () => { saveNotes(getNotes().filter((n) => !sameNote(n, info))); close(); refresh(); toast('笔记删掉了'); };
  $('#noteOk').onclick = () => {
    const n = $('#noteInput').value.trim();
    saveNotes([...getNotes().filter((x) => !sameNote(x, info)),
      { t: info.t, q: info.q, k: info.k || 0, s: info.s || '', n, ctx: info.ctx || '', at: old ? old.at : Date.now() }]);
    close(); refresh(); toast(n ? '记下了' : '做了记号');
  };
}
function noteFromSelection(sel) { // sel：{ p 段落, text 选中的字 }
  const p = sel.p, full = p.textContent, q = paraKey(full), prev = p.previousElementSibling;
  const picked = sel.text.length >= full.length * 0.9 ? '' : sel.text.slice(0, 120); // 差不多选了整段，就当整段
  openNote({ t: R.chapters[+p.closest('.chap').dataset.i].t, q, k: paraNth(p), s: picked,
    ctx: q.length < 15 && prev && prev.tagName === 'P' ? prev.textContent.slice(0, 30) : '', show: picked || full }); // 短句带上一段，方便在原稿里找
}
// 选中正文里的字：屏幕下方出现两个小按钮
let selInfo = null, selLast = null, selGoneAt = 0, selHideT = null;
document.addEventListener('selectionchange', () => {
  const sel = document.getSelection();
  let info = null;
  if (R.book && sel && !sel.isCollapsed && sel.rangeCount) {
    const node = sel.getRangeAt(0).startContainer, el = node.nodeType === 1 ? node : node.parentElement;
    const p = el && el.closest('#content p:not(.sep)');
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (p && text) info = { p, text };
  }
  if (selInfo && !info) { selGoneAt = Date.now(); if (R.stale) setTimeout(redrawStale, 800); }
  selInfo = info;
  if (info) selLast = info;
  clearTimeout(selHideT);
  if (info) $('#selBar').hidden = false;
  else selHideT = setTimeout(() => { $('#selBar').hidden = true; }, 400); // 晚一点收：点按钮的那一下，系统可能先把选中取消掉
});
const selActive = () => !!selInfo || Date.now() - selGoneAt < 500; // 正选着字，或刚点了一下取消选中
function takeSel() {
  const v = selInfo || (Date.now() - selGoneAt < 900 ? selLast : null);
  const sel = document.getSelection(); if (sel) sel.removeAllRanges();
  clearTimeout(selHideT); $('#selBar').hidden = true;
  return v && v.p.isConnected ? v : null;
}
$('#selNote').onclick = () => { const v = takeSel(); if (v) noteFromSelection(v); };
$('#selFind').onclick = () => { const v = takeSel(); if (!v) return; openToc(); tocTab = 'find'; runFind(v.text.slice(0, 30)); };

const notesSorted = () => getNotes().map((n, i) => ({ ...n, i, ci: chapIndex(n.t) })).sort((x, y) => (x.ci - y.ci) || (x.at - y.at));
function renderNotes() {
  const list = notesSorted(), bar = $('#tocBar');
  const handled = ((LS.get('inboxAck', {}) || {}).handled || {})[R.book.id.slice(3)] || {}; // 电脑上已经处理过的
  if (list.length || ghToken()) {
    bar.hidden = false;
    bar.innerHTML = `<span>${list.length} 条</span>${list.length ? '<button id="notesCopy">复制全部</button><button id="notesClear">清空</button>' : ''}`
      + (R.book.source !== 'pc' ? '' : ghToken() ? `<i id="notesState">${esc(notesStateText())}</i>` : '<i id="notesState" class="setup">想让电脑自动收到这些笔记？点这里设置</i>');
  }
  $('#tocList').innerHTML = list.length ? list.map((n) => `<li class="item" data-note="${n.i}">
      <div class="it"><b>${esc(n.t)}</b></div>${n.s ? `<div class="iq"><mark>${esc(n.s)}</mark></div>` : ''}
      <div class="iq">${esc(n.q)}${n.q.length >= 50 ? '…' : ''}</div>${n.n ? `<div class="in">${esc(n.n)}</div>` : ''}
      ${handled[noteUid(n)] ? `<div class="ih">✓ 电脑上处理了：${esc(handled[noteUid(n)])}</div>` : ''}
      <button class="idel" data-del-note="1">删除</button><button class="iedit" data-edit-note="1">改</button></li>`).join('')
    : `<li class="tocempty">还没有笔记。看书时长按选中几个字，点屏幕下方的「记一笔」（错字、矛盾、想改的地方）。${ghToken() ? '记下的笔记会自动送到电脑，写书的会话自己会去读。' : '记完到这里点「复制全部」，在电脑上粘贴给 Claude 照着改。'}</li>`;
}

/* 笔记自动送到电脑：加密后放到 GitHub 上「书房数据」仓库的 inbox 分支，电脑定时来取，写进那本书的文件夹。
   要一个只能写这一个仓库的 GitHub 令牌（管理 → 笔记自动送到电脑）。令牌只存在这台手机上，不进备份。 */
const GH_REPO = (location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : 'Bennytks456') + '/shufang-data';
const ghToken = () => LS.get('ghToken', '');
const gh = (path, opt = {}) => fetch('https://api.github.com/repos/' + GH_REPO + path, { ...opt, cache: 'no-store',
  headers: { Authorization: 'Bearer ' + ghToken(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
// 每条笔记的编号。改了内容就算新的一条，电脑上「处理过」的记号不会错安到改过的笔记上
function noteUid(n) {
  if (n.u) return n.u; // 章改过名的笔记：编号在改名前定住了（见 followRenames）
  const str = [n.t, n.q, n.k || 0, n.s || '', n.n || ''].join('\u0001');
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return (n.at || 0).toString(36).slice(-5).padStart(5, '0') + h.toString(36).padStart(7, '0').slice(-5);
}
function notesPayload() { // 所有「我的书」的笔记；清空了的书也带上，电脑那边才知道清空了
  const books = {}, titles = Object.fromEntries(LS.get('cloudBooks', []).map((b) => [b.key, b.title]));
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k.startsWith('notes:pc:')) continue;
    const key = k.slice(9);
    books[key] = { title: titles[key] || key, notes: LS.get(k, []).map((n) => ({ id: noteUid(n), t: n.t, q: n.q, k: n.k || 0, s: n.s || '', n: n.n || '', ctx: n.ctx || '', at: n.at || 0 }))
      .sort((x, y) => x.t.localeCompare(y.t, 'zh-Hans-CN', { numeric: true }) || x.at - y.at) };
  }
  return { v: 1, at: Date.now(), books };
}
async function sealNotes(obj) { // "SN1" + 盐(16) + iv(12) + 密文
  const hex = LS.get('salt2', '');
  const salt = hex ? Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16)) : crypto.getRandomValues(new Uint8Array(16));
  const k = await getKeys(LS.get('syncKey', ''), salt), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k.aes, new TextEncoder().encode(JSON.stringify(obj))));
  const out = new Uint8Array(31 + ct.length);
  out.set([83, 78, 49]); out.set(salt, 3); out.set(iv, 19); out.set(ct, 31);
  let bin = '';
  for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
  return btoa(bin);
}
let notesT = null, notesBusy = false;
function notesStateText() {
  if (notesBusy) return '正在送到电脑…';
  if (LS.get('notesErr', '')) return '没送出去：' + LS.get('notesErr', '');
  if (LS.get('notesDirty', false)) return '马上自动送到电脑';
  const sent = LS.get('notesSent', 0), got = (LS.get('inboxAck', {}) || {}).at || 0;
  return !sent ? '会自动送到电脑' : got >= sent ? '电脑已经收到' : '已送出，等电脑来取（最多几分钟）';
}
function notesState() { const el = $('#notesState'); if (el && ghToken()) el.textContent = notesStateText(); }
function notesChanged() { // 笔记有变化：过 3 秒自动送（连着记几条只送一次）
  LS.set('notesRev', LS.get('notesRev', 0) + 1); LS.set('notesDirty', true);
  clearTimeout(notesT); notesT = setTimeout(pushNotes, 3000);
  notesState();
}
async function pushNotes() {
  if (notesBusy || !ghToken() || !LS.get('syncKey', '') || !LS.get('notesDirty', false)) return;
  notesBusy = true; notesState();
  const rev = LS.get('notesRev', 0);
  try {
    const payload = notesPayload();
    const body = { message: 'notes', branch: 'inbox', content: await sealNotes(payload) };
    for (let i = 0; ; i++) {
      const cur = await gh('/contents/notes.bin?ref=inbox');
      if (cur.status === 401) { setTokenBad(true); throw new Error('令牌不对，或者过期了'); }
      if (cur.ok) body.sha = (await cur.json()).sha; else delete body.sha;
      const r = await gh('/contents/notes.bin', { method: 'PUT', body: JSON.stringify(body) });
      if (r.ok) break;
      if (r.status === 401) { setTokenBad(true); throw new Error('令牌不对，或者过期了'); }
      if (r.status === 403 || r.status === 404) throw new Error('令牌没有写「书房数据」仓库的权限');
      if ((r.status !== 409 && r.status !== 422) || i >= 1) throw new Error('GitHub 没收下（' + r.status + '）'); // 409：刚好撞上别的写入，重拿一次再写
    }
    LS.set('notesSent', payload.at); LS.set('notesErr', ''); setTokenBad(false);
    if (LS.get('notesRev', 0) === rev) LS.set('notesDirty', false); // 送的过程中又记了新的：留着，下面再送一次
  } catch (e) {
    LS.set('notesErr', e instanceof TypeError ? '没连上网，稍后自动再试' : e.message);
  } finally {
    notesBusy = false; notesState();
    if (!LS.get('notesErr', '') && LS.get('notesDirty', false)) { clearTimeout(notesT); notesT = setTimeout(pushNotes, 1500); }
  }
}
// GitHub 令牌被拒（过期了、被删了）：书架顶上出一条提醒，点它去换；令牌一好用提醒自己收起来。
// 不提醒的话用户不会知道：笔记悄悄送不出去，同步也悄悄退回每小时只能问 60 次的慢路
function setTokenBad(bad) {
  if (!!LS.get('tokenBad', 0) !== bad) { if (bad) LS.set('tokenBad', Date.now()); else localStorage.removeItem('tokenBad'); }
  showTokBar();
}
function showTokBar() { $('#tokBar').hidden = !(ghToken() && LS.get('tokenBad', 0)); }
$('#tokBar').onclick = () => askToken();
function askToken() {
  const inp = $('#tokInput');
  inp.value = ''; inp.placeholder = ghToken() ? '已经设好了；要换就贴新的令牌' : 'github_pat_…';
  $('#tokOff').hidden = !ghToken();
  document.body.classList.add('tok-open');
  const close = () => { document.body.classList.remove('tok-open'); inp.blur(); };
  $('#tokCancel').onclick = close;
  $('#tokOff').onclick = () => { localStorage.removeItem('ghToken'); setTokenBad(false); close(); toast('关掉了，笔记不再自动送到电脑'); if (R.book && tocTab === 'notes') renderTocTab(); };
  $('#tokOk').onclick = async () => {
    const t = inp.value.trim(), old = ghToken();
    if (!t) { close(); return; }
    toast('正在检查令牌…', 8000);
    LS.set('ghToken', t);
    const undo = () => { if (old) LS.set('ghToken', old); else localStorage.removeItem('ghToken'); };
    try {
      const r = await gh('/branches/inbox');
      if (r.status === 401) { undo(); toast('这个令牌不对，或者已经过期', 4500); return; }
      if (!r.ok) { undo(); toast('这个令牌碰不到「书房数据」仓库。建的时候要选中 shufang-data', 5000); return; }
    } catch (e) { undo(); toast('没连上网，等一下再试', 3500); return; }
    close();
    LS.set('notesErr', ''); LS.set('notesDirty', true);
    await pushNotes();
    const err = LS.get('notesErr', '');
    if (err) { undo(); toast('令牌能读不能写：' + err + '。建的时候 Contents 要选 Read and write', 6000); }
    else toast('设好了，以后笔记会自动送到电脑', 3500);
    if (R.book && tocTab === 'notes') renderTocTab();
  };
}
function notesText() {
  const list = notesSorted();
  let out = `《${R.book.title}》阅读笔记（${list.length} 条）\n`, last = null;
  for (const n of list) {
    if (n.t !== last) { last = n.t; out += `\n【${n.t}】\n`; }
    out += `原文：「${n.q}${n.q.length >= 50 ? '…' : ''}」${n.ctx ? `（上一段：「${n.ctx}${n.ctx.length >= 30 ? '…' : ''}」）` : ''}\n`
      + (n.s ? `选中：「${n.s}」\n` : '') + `笔记：${n.n || '（只做了记号）'}\n\n`;
  }
  return out.trim() + '\n';
}
async function copyNotes() {
  const text = notesText(), n = getNotes().length;
  try { await navigator.clipboard.writeText(text); toast(`已复制 ${n} 条，到电脑上粘贴就行`, 3000); }
  catch { await shareFile(`${R.book.title}_笔记.txt`, text, 'text/plain'); }
}

/* 搜索：在整本书里找一个词，一段算一处 */
let findQ = '', findHits = [], findBook = null, findT = null;
function runFind(q) {
  findQ = q.trim(); findHits = []; findBook = R.book.id;
  if (findQ) {
    const needle = findQ.toLowerCase();
    R.chapters.forEach((ch, ci) => {
      let nth = 0;
      for (const raw of ch.x.split('\n')) {
        const line = raw.trim();
        const k = line ? line.toLowerCase().indexOf(needle) : -1;
        if (k < 0) continue;
        const a = Math.max(0, k - 14), e = k + findQ.length;
        findHits.push({ ci, nth: nth++, pre: line.slice(a, k), hit: line.slice(k, e), post: line.slice(e, e + 30), more: a > 0 });
      }
    });
  }
  if (tocTab === 'find') renderTocTab();
}
function renderFind() {
  if (findBook !== R.book.id) { findQ = ''; findHits = []; }
  const inp = $('#findInput'), bar = $('#tocBar');
  if (document.activeElement !== inp) inp.value = findQ;
  if (findQ) {
    bar.hidden = false;
    bar.innerHTML = `<span>${findHits.length ? `找到 ${findHits.length} 处，在 ${new Set(findHits.map((h) => h.ci)).size} 章里` : '没找到'}</span>`;
  }
  $('#tocList').innerHTML = !findQ ? '<li class="tocempty">输入人名、地名或一句话，在整本书里找。</li>'
    : findHits.slice(0, 300).map((h, i) => `<li class="item hitrow" data-hit="${i}"><div class="it"><b>${esc(R.chapters[h.ci].t)}</b></div>
      <div class="iq">${h.more ? '…' : ''}${esc(h.pre)}<mark>${esc(h.hit)}</mark>${esc(h.post)}</div></li>`).join('')
      + (findHits.length > 300 ? '<li class="tocempty">只列出前 300 处，把词写得具体一点试试。</li>' : '');
}
$('#findInput').addEventListener('input', (e) => { if (e.isComposing) return; clearTimeout(findT); findT = setTimeout(() => runFind(e.target.value), 250); });
$('#findInput').addEventListener('compositionend', (e) => runFind(e.target.value));
$('#findInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(findT); runFind(e.target.value); e.target.blur(); } });

// 跳到某一章里的某一段，闪一下。pick：从这一章的段落里挑出要的那段
function focusPara(ci, pick) {
  const sec = secEl(ci);
  const p = sec && pick([...sec.querySelectorAll('p')]);
  if (!p) return;
  scroller.scrollTop = Math.max(0, p.offsetTop - scroller.clientHeight * 0.25);
  p.classList.add('hit'); setTimeout(() => p.classList.remove('hit'), 2600);
}
// 只滚目录自己，不用 scrollIntoView（它会连带整个页面一起滚，iPhone 上会让目录栏画不出来）
function jumpToc() {
  const ol = $('#tocList'), cur = $('#tocList .cur');
  if (cur) ol.scrollTop = Math.max(0, cur.offsetTop - ol.clientHeight / 2 + cur.offsetHeight / 2);
}
function closeToc() { document.body.classList.remove('toc-open'); $('#findInput').blur(); }
$('#btnToc').onclick = () => openToc();
$('#btnMark').onclick = addMark;
$('#tocJump').onclick = jumpToc;
$('#tocMask').onclick = closeToc;
$('#tocTabs').onclick = (e) => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  tocTab = b.dataset.tab; renderTocTab();
  if (tocTab === 'toc') jumpToc();
  if (tocTab === 'find') $('#findInput').focus();
};
$('#tocBar').onclick = async (e) => {
  if (e.target.id === 'notesState') { if (!ghToken()) askToken(); else if (LS.get('notesErr', '')) { LS.set('notesErr', ''); pushNotes(); } return; }
  if (e.target.id === 'notesCopy') copyNotes();
  if (e.target.id === 'notesClear' && await sheet(`清空这本书的 ${getNotes().length} 条笔记？`, [{ label: '清空', value: 1, danger: true }])) { saveNotes([]); renderTocTab(); markNoted(); }
};
$('#tocList').onclick = (e) => {
  const li = e.target.closest('li'); if (!li) return;
  if (e.target.closest('[data-del-mark]')) { const l = getMarks(); l.splice(+li.dataset.mark, 1); LS.set('marks:' + R.book.id, l); renderTocTab(); return; }
  const note = li.dataset.note != null ? getNotes()[+li.dataset.note] : null;
  if (note && e.target.closest('[data-del-note]')) { const l = getNotes(); l.splice(+li.dataset.note, 1); saveNotes(l); renderTocTab(); markNoted(); return; }
  if (note && e.target.closest('[data-edit-note]')) { openNote({ ...note, show: note.s || note.q }); return; }
  const go = (ci, ratio, pick) => {
    if (ci < 0) { toast('这一章已经不在了'); return; }
    closeToc(); document.body.classList.remove('menu-on');
    goChapter(ci, ratio);
    if (pick) requestAnimationFrame(() => focusPara(ci, pick));
  };
  if (li.dataset.i != null) go(+li.dataset.i);
  else if (li.dataset.mark != null) { const m = getMarks()[+li.dataset.mark]; go(chapIndex(m.t), m.r); }
  else if (note) go(chapIndex(note.t), 0, (ps) => { const m = ps.filter((x) => paraKey(x.textContent) === note.q); return m[note.k || 0] || m[0]; });
  else if (li.dataset.hit != null) {
    const h = findHits[+li.dataset.hit], low = h.hit.toLowerCase();
    go(h.ci, 0, (ps) => { const m = ps.filter((x) => x.textContent.toLowerCase().includes(low)); return m[h.nth] || m[0]; });
  }
};

/* ---------- 听书 ----------
   用手机自带的朗读，一段一段读：读到哪段哪段变色，读完一章接着读下一章。 */
const synth = window.speechSynthesis || null;
const TTS = { on: false, paused: false, ses: 0, ci: 0, pi: 0, auto: false, lock: null, u: null };
const RATES = [0.8, 1, 1.2, 1.5, 1.8];
const zhVoices = () => (synth ? synth.getVoices().filter((v) => /^(zh|yue)/i.test(v.lang)) : []);
const voiceKind = (v) => (/HK|yue/i.test(v.lang) ? '粤语' : /TW/i.test(v.lang) ? '台湾国语' : '普通话');
function ttsVoice() {
  const vs = zhVoices();
  return vs.find((v) => v.voiceURI === settings.ttsVoice) || vs.find((v) => /zh[-_]CN/i.test(v.lang)) || vs[0] || null;
}
const ttsEls = () => { const sec = secEl(TTS.ci); return sec ? [...sec.querySelectorAll('h2, p:not(.sep)')] : []; };
const ttsUnmark = () => $$('#content .speaking').forEach((p) => p.classList.remove('speaking'));
const ttsFirstVisible = () => { const top = scroller.scrollTop + 10; return Math.max(0, ttsEls().findIndex((p) => p.offsetTop + p.offsetHeight > top)); };
function ttsShow() {
  $('#ttsBar').hidden = !TTS.on;
  $('#ttsPlay').textContent = TTS.paused ? '继续' : '暂停';
  $('#ttsRate').textContent = (settings.ttsRate || 1).toFixed(1) + '×';
  $('#tTts b').textContent = TTS.on ? '■' : '▶';
  $('#tTtsTxt').textContent = TTS.on ? '停止' : '听书';
}
async function ttsLock() { // 朗读时不让屏幕自己熄掉（熄屏后 iPhone 会把朗读停掉）
  try {
    if (navigator.wakeLock && !TTS.lock) { TTS.lock = await navigator.wakeLock.request('screen'); TTS.lock.addEventListener('release', () => { TTS.lock = null; }); }
  } catch (e) { /* 不支持就算了 */ }
}
function ttsStart() {
  if (!synth || !window.SpeechSynthesisUtterance) { toast('这台设备不支持朗读'); return; }
  document.body.classList.remove('menu-on');
  TTS.on = true; TTS.paused = false; TTS.ci = R.c;
  TTS.pi = ttsFirstVisible(); // 从屏幕上看到的第一段读起
  ttsShow(); ttsLock(); ttsSpeak();
}
function ttsSpeak() {
  if (!TTS.on || TTS.paused) return;
  let els = ttsEls();
  if (!els.length) { TTS.auto = true; goChapter(TTS.ci, 0); TTS.auto = false; els = ttsEls(); TTS.pi = 0; } // 这一章不在画面上了：先画出来
  if (TTS.pi >= els.length) { // 这一章读完了
    recordPos(TTS.ci, 1); // 听完一章 = 读完一章
    if (TTS.ci >= R.chapters.length - 1) { ttsStop(); toast('这本书读完了'); return; }
    TTS.ci++; TTS.pi = 0;
    if (!secEl(TTS.ci)) { TTS.auto = true; goChapter(TTS.ci, 0); TTS.auto = false; }
    els = ttsEls();
  }
  const el = els[TTS.pi];
  if (!el) { ttsStop(); return; }
  ttsUnmark(); el.classList.add('speaking');
  const top = Math.max(0, el.offsetTop - scroller.clientHeight * 0.3);
  if (Math.abs(scroller.scrollTop - top) > 4) scroller.scrollTo({ top, behavior: 'smooth' });
  R.moved = true; // 听过也算读过，进度照记
  const u = new SpeechSynthesisUtterance(el.textContent);
  const v = ttsVoice();
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'zh-CN';
  u.rate = settings.ttsRate || 1;
  const ses = ++TTS.ses;
  u.onend = () => { if (ses !== TTS.ses || !TTS.on || TTS.paused) return; TTS.pi++; ttsSpeak(); };
  u.onerror = (e) => {
    if (ses !== TTS.ses || !TTS.on || e.error === 'interrupted' || e.error === 'canceled') return;
    ttsStop(); toast('朗读出错了，再点一次「听书」试试');
  };
  TTS.u = u; // 留着引用，不然有的浏览器会把它回收掉，收不到「读完了」
  synth.speak(u);
}
function ttsRestart(d = 0) { // 重新从某一段读：0 这一段，-1 上一段，1 下一段
  TTS.ses++; synth.cancel();
  TTS.pi = Math.max(0, TTS.pi + d); TTS.paused = false;
  ttsShow(); setTimeout(ttsSpeak, 80);
}
function ttsToggle() {
  if (TTS.paused) { ttsRestart(0); return; }
  TTS.paused = true; TTS.ses++; synth.cancel(); ttsShow();
}
function ttsFollow(ci) { // 听书时自己换了章
  TTS.ses++; synth.cancel(); TTS.ci = ci; TTS.pi = 0; ttsUnmark();
  requestAnimationFrame(() => { TTS.pi = ttsFirstVisible(); setTimeout(ttsSpeak, 80); });
}
function ttsStop() {
  if (!TTS.on) return;
  TTS.on = false; TTS.paused = false; TTS.ses++;
  try { synth.cancel(); } catch (e) { /* 没在读 */ }
  ttsUnmark(); ttsShow();
  try { if (TTS.lock) TTS.lock.release(); } catch (e) { /* 已经放开了 */ }
  TTS.lock = null;
}
async function ttsPickVoice() {
  const vs = zhVoices();
  if (!vs.length) { toast('没找到中文声音。到 iPhone「设置 → 辅助功能 → 朗读内容 → 声音」里下载一个', 4500); return; }
  const cur = ttsVoice();
  const v = await sheet('用哪个声音读', vs.slice(0, 14).map((x) => ({ label: `${x === cur ? '✓ ' : ''}${voiceKind(x)} · ${x.name}`, value: x.voiceURI })));
  if (!v) return;
  settings.ttsVoice = v; saveSettings();
  if (TTS.on) ttsRestart(0);
}
$('#tTts').onclick = () => (TTS.on ? ttsStop() : ttsStart());
$('#ttsPlay').onclick = ttsToggle;
$('#ttsPrev').onclick = () => ttsRestart(-1);
$('#ttsNext').onclick = () => ttsRestart(1);
$('#ttsRate').onclick = () => {
  settings.ttsRate = RATES[(RATES.indexOf(settings.ttsRate || 1) + 1) % RATES.length]; saveSettings(); ttsShow();
  if (TTS.on && !TTS.paused) ttsRestart(0);
};
$('#ttsVoice').onclick = ttsPickVoice;
$('#ttsStop').onclick = ttsStop;
if (synth) {
  synth.getVoices(); // 有的浏览器要先问一次，声音才会准备好
  window.addEventListener('pagehide', () => { try { synth.cancel(); } catch (e) { /* 没在读 */ } });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !TTS.on || TTS.paused) return;
  ttsLock();
  if (!synth.speaking) { TTS.ses++; setTimeout(ttsSpeak, 300); } // 回到书房时朗读要是被系统停了，从这一段接着读
});

if ('serviceWorker' in navigator) {
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded && !R.book) { reloaded = true; location.reload(); } });
}

/* ---------- 检查更新 ---------- */
// 比版本号：'15.10.0' > '15.2.0'
function cmpVer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}
let lastUpdCheck = 0, newVer = null;
async function checkUpdate(manual) {
  if (!manual && Date.now() - lastUpdCheck < 5 * 60000) return;
  lastUpdCheck = Date.now();
  if (manual) toast('正在检查更新…', 8000);
  try {
    const info = await (await fetch('version.json?t=' + Date.now(), { cache: 'no-store' })).json();
    if (cmpVer(info.v, VERSION) > 0) {
      newVer = info;
      if (manual) { applyUpdate(); return; }
      showUpdBar();
    } else if (manual) toast(`已经是最新版 V${VERSION}`);
  } catch (e) {
    if (manual) toast('检查不了更新，看看有没有联网');
  }
}
function showUpdBar() {
  if (!newVer) return;
  const bar = $('#updBar');
  bar.innerHTML = `<b>有新版本 V${esc(newVer.v)}</b>${newVer.note ? `<span>${esc(newVer.note)}</span>` : ''}<i>点这里更新</i>`;
  bar.hidden = false;
}
async function applyUpdate() {
  toast(newVer ? `正在更新到 V${newVer.v}…` : '正在更新…', 8000);
  saveProgress();
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) await reg.update();
    for (const k of await caches.keys()) if (k !== 'shufang-fonts') await caches.delete(k); // 字体留着
  } catch (e) { console.warn(e); }
  location.reload();
}
$('#updBar').onclick = applyUpdate;
$('#ver').onclick = () => checkUpdate(true);

/* ---------- 启动 ---------- */
$('#ver').innerHTML = `书房 V${VERSION} · <u>检查更新</u>`;
document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(); });
applySettings();
showTokBar();
renderShelf();
updateSyncBtn();
migrateChoices().then(fixDots).then(fixStale).then(() => { renderShelf(); if (LS.get('pickPending', false)) askNewBooks(false); cloudSync(false); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { cloudSync(false); checkUpdate(false); } });
setInterval(() => { if (!document.hidden) { cloudSync(false); pushNotes(); } }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pushNotes(); });
setTimeout(pushNotes, 2500); // 上次没送出去的笔记，打开书房时再送
setTimeout(() => checkUpdate(false), 1500);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
