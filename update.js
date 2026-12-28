/* التحديث من الإنترنت ومن الشبكة المحلية.
   يُنزَّل الإصدار الجديد إلى مجلد بيانات البرنامج، ولا يُمس الملف المثبّت. يعمل به البرنامج عند الفتح التالي.
   والحاسبة التي تعمل بإصدار أحدث تعطيه مباشرة للحاسبات المربوطة بها على الشبكة المحلية، ولو كان الإنترنت مقطوعاً.
   لا يُقبل ملف إلا بتوقيع مفتاح التحديث وبصمته الصحيحة، فلا أثر لمن يغيّر الملف في الطريق أو في مكان النشر.
   إن لم تظهر شاشة الدخول مرتين متتاليتين بعد التحديث يعود البرنامج وحده إلى الإصدار الذي قبله. */
const { app, ipcMain } = require('electron');
const path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const fs = require('original-fs');   // ملفات asar تُعامل هنا كملفات عادية
const PUB = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAekyHkGLR4VL0c5IxIBNr8ItHRBDTaQ1ogriK3KvxYzA=\n-----END PUBLIC KEY-----\n';
const REPO = 'controlcenter087-commits/Control-Center', BR = 'program-update';
const SRC = [f => [`https://raw.githubusercontent.com/${REPO}/${BR}/${f}?t=${Math.floor(Date.now() / 60000)}`, {}], f => [`https://api.github.com/repos/${REPO}/contents/${f}?ref=${BR}`, { Accept: 'application/vnd.github.raw+json' }]];
const DIR = path.join(process.env.FEEDER_DATA_ROOT || app.getPath('appData'), 'FeederControl', 'updates'), STATE = path.join(DIR, 'state.json');
const OWN = require('./package.json').version, RUNS = path.dirname(__dirname) === DIR;   // RUNS: هذا الإصدار وصل من الإنترنت
const cmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const read = () => { try { const s = JSON.parse(fs.readFileSync(STATE, 'utf8')); return s && typeof s === 'object' ? s : {}; } catch (e) { return {}; } };
const write = s => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(STATE + '.tmp', JSON.stringify(s)); fs.renameSync(STATE + '.tmp', STATE); };
const text = m => JSON.stringify([m.v, m.el, m.size, m.sha, m.file, m.n]);
function signed(m) {
  try { return !!m && /^\d+\.\d+\.\d+$/.test(m.v) && m.file === 'app-' + m.v + '.asar' && crypto.verify(null, Buffer.from(text(m)), PUB, Buffer.from(m.sig, 'base64')); } catch (e) { return false; }
}
const fits = m => String(m.el) === process.versions.electron.split('.')[0];   // تحديث يحتاج محرّكاً آخر يصل بمثبّت كامل
const whole = m => { try { const b = fs.readFileSync(path.join(DIR, m.file)); return b.length === m.size && sha(b) === m.sha; } catch (e) { return false; } };

/* عند الفتح: الأحدث أولاً، ثم الذي قبله */
function pick() {
  let s = read(); if (!s.cur) return null;
  if (s.run && s.run.n >= 2 && !(s.bad || []).includes(s.run.v)) { refuse(s.run.v); s = read(); }
  for (const m of [s.cur, s.prev]) if (signed(m) && fits(m) && cmp(m.v, OWN) > 0 && !(s.bad || []).includes(m.v) && whole(m)) return { v: m.v, dir: path.join(DIR, m.file) };
  return null;
}
function refuse(v) { try { const s = read(); s.bad = (s.bad || []).filter(x => x !== v).concat(v).slice(-10); delete s.run; write(s); } catch (e) { } }

/* يُستدعى مرة واحدة بعد التأكد أن البرنامج غير مفتوح، وقبل أن تُفتح البيانات */
function started() {
  try {
    const s = read(); if (!s.cur && !RUNS) return;
    if (RUNS) {
      if (!s.run || s.run.v !== OWN) { keep(); s.run = { v: OWN, n: 0 }; }
      s.run.n++; write(s);
    }
    const on = new Set([s.cur, s.prev].filter(m => m && (RUNS || cmp(m.v, OWN) > 0)).map(m => m.file)); fs.readdirSync(DIR).forEach(f => { if (/^app-.*\.asar(\.tmp)?$/.test(f) && !on.has(f)) try { fs.unlinkSync(path.join(DIR, f)); } catch (e) { } });
  } catch (e) { }
}
/* نسخة من البيانات قبل أول فتح بإصدار جديد. تبقى آخر نسختين */
function keep() {
  try {
    const src = path.dirname(DIR), out = path.join(DIR, 'data-before-' + OWN); fs.rmSync(out, { recursive: true, force: true });
    const cp = (a, b) => { const t = fs.statSync(a); if (t.isDirectory()) { fs.mkdirSync(b, { recursive: true }); fs.readdirSync(a).forEach(f => { if (f !== 'LOCK') cp(path.join(a, f), path.join(b, f)); }); } else fs.copyFileSync(a, b); };
    ['Local Storage', 'accounts-safe.json'].forEach(f => { if (fs.existsSync(path.join(src, f))) { fs.mkdirSync(out, { recursive: true }); cp(path.join(src, f), path.join(out, f)); } });
    fs.readdirSync(DIR).filter(f => f.startsWith('data-before-')).sort((a, b) => cmp(b.slice(12), a.slice(12))).slice(2).forEach(f => fs.rmSync(path.join(DIR, f), { recursive: true, force: true }));
  } catch (e) { }
}
const healthy = () => { try { const s = read(); if (RUNS && s.run && s.run.v === OWN && s.run.n) { s.run.n = 0; write(s); } } catch (e) { } };

/* قرار المطور: متى يُنزَّل التحديث على هذه الحاسبة. بلا قرار تصل التحديثات تلقائياً كما كانت */
const GATE = path.join(DIR, 'gate.json');
const gate = () => { try { const g = JSON.parse(fs.readFileSync(GATE, 'utf8')); return g && g.mode === 'choose' ? { mode: 'choose', v: String(g.v || '') } : { mode: 'auto' }; } catch (e) { return { mode: 'auto' }; } };
const may = v => { const g = gate(); return g.mode === 'auto' || /^\d+\.\d+\.\d+$/.test(g.v) && cmp(v, g.v) <= 0; };
function gateSet(g) {
  const n = JSON.stringify(g && g.mode === 'choose' ? { mode: 'choose', v: String(g.v || '') } : { mode: 'auto' });
  try { if (n !== JSON.stringify(gate())) { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(GATE + '.tmp', n); fs.renameSync(GATE + '.tmp', GATE); } } catch (e) { }
  // تحديث نُزّل ولم يعمل بعد ثم مُنع: لا يعمل عند الفتح التالي
  try { const s = read(); if (s.cur && s.cur.v !== OWN && cmp(s.cur.v, OWN) > 0 && !may(s.cur.v)) { s.cur = s.prev && s.prev.v !== s.cur.v ? s.prev : null; s.prev = null; write(s); St.ready = ''; St.n = ''; } } catch (e) { }
}
/* الرجوع خطوة واحدة: إلى الإصدار المحفوظ قبل هذا، وإلا إلى المثبّت على الحاسبة */
const base = () => { try { return require(path.join(app.getAppPath(), 'package.json')).version; } catch (e) { return ''; } };
function target() {
  if (!RUNS) return ''; const s = read(), p = s.prev, b = base(); if (s.cur && s.cur.v !== OWN) return '';
  return p && p.v !== OWN && signed(p) && fits(p) && cmp(p.v, b) > 0 && !(s.bad || []).includes(p.v) && whole(p) ? p.v : b;
}
const back = () => { const to = target(); if (!to) return { ok: false }; refuse(OWN); return { ok: (read().bad || []).includes(OWN), to }; };
function info() {
  const os = require('os'), s = read();
  return { base: base(), to: target(), os: os.version() + ' ' + os.release(), arch: os.arch(), mem: Math.round(os.freemem() / 1048576) + ' من ' + Math.round(os.totalmem() / 1048576) + ' MB', el: process.versions.electron, gate: gate(), cur: s.cur ? s.cur.v : '', prev: s.prev ? s.prev.v : '', bad: s.bad || [] };
}

/* التنزيل */
const St = { v: OWN, ready: '', n: '', at: 0, err: '', last: '', lan: 0 }; let busy = null, tell = () => { };
async function get(f, ms) {
  const { net } = require('electron'); let last;
  for (const u of SRC) { try { const [url, headers] = u(f), r = await net.fetch(url, { headers, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error('http ' + r.status); return Buffer.from(await r.arrayBuffer()); } catch (e) { last = e; } }
  throw last;
}
/* إصدار أحدث من هذا المعروض، موجود على القرص وصالح للفتح التالي */
const ahead = (v, s) => { const c = s.cur; return !!c && cmp(c.v, v) > 0 && signed(c) && fits(c) && !(s.bad || []).includes(c.v) && may(c.v) && whole(c); };
const ready = (m, lan) => { St.ready = m.v; St.n = String(m.n || ''); St.lan = lan ? 1 : 0; tell(); };
/* يفحص الملف ويحفظه للفتح التالي، من أي طريق وصل */
async function take(m, load, lan) {
  const s = read();
  if (!(s.cur && s.cur.v === m.v && s.cur.sha === m.sha && whole(m))) {
    const b = zlib.gunzipSync(await load(), { maxOutputLength: 64 << 20 }); if (b.length !== m.size || sha(b) !== m.sha) { St.err = 'file'; return; }
    const f = path.join(DIR, m.file); fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(f + '.tmp', b); fs.renameSync(f + '.tmp', f); if (!whole(m)) { St.err = 'disk'; return; }
    const z = read(); z.prev = RUNS && z.run && z.run.v === OWN ? (z.cur && z.cur.v === OWN ? z.cur : z.prev) : null; z.cur = { v: m.v, el: m.el, size: m.size, sha: m.sha, file: m.file, n: m.n, sig: m.sig }; if (!may(m.v)) return; write(z);
  }
  ready(m, lan);
}
function check() {
  return busy = busy || (async () => {
    try {
      const m = JSON.parse((await get('latest.json', 15000)).toString('utf8')), s = read(); St.at = Date.now(); St.err = '';
      if (!signed(m)) { St.err = 'sign'; return St; } St.last = m.v;
      if (!fits(m) || cmp(m.v, OWN) <= 0 || (s.bad || []).includes(m.v)) return St; if (!may(m.v)) { if (!(St.ready && may(St.ready))) St.ready = ''; return St; }
      if (ahead(m.v, s)) { if (St.ready !== s.cur.v) ready(s.cur); return St; }   // وصل من الشبكة المحلية أحدث مما على الإنترنت
      await take(m, () => get(m.file + '.gz', 180000), St.lan && St.ready === m.v);
    } catch (e) { St.err = 'net'; }
    return St;
  })().finally(() => { busy = null; });
}
/* الشبكة المحلية: كل حاسبة تعلن أحدث إصدار سليم عندها، ومن كان أقدم يطلب ملفه منها.
   الإصدار الذي وُضع هنا يُعلن فوراً، قبل أن يُفتح وقبل أن يُنشر على الإنترنت. إن لم يعمل على حاسبة رجعت وحدها إلى ما قبله.
   وhold في state.json يوقف نقل إصدار يُراد تجربته على حاسبة واحدة، إلى أن يُنشر على الإنترنت */
let lan = null, want = null, site = null;
const held = (s, v) => s.hold === v && !(St.last && cmp(St.last, v) >= 0);
function mine() {
  if (!RUNS) return null; const s = read(), m = [s.cur, s.prev].find(x => x && x.v === OWN);
  if (!m || !signed(m) || !s.run || s.run.v !== OWN || s.run.n || (s.bad || []).includes(OWN) || held(s, OWN)) return null; return m;
}
const newest = () => { const s = read(); return ahead(OWN, s) && !held(s, s.cur.v) ? s.cur : mine(); };
const offer = d => { const m = newest(), h = site && site.host(); if (m) lan.post(d, { t: 'v', m }); if (h) lan.post(d, { t: 's', h }); };
/* وُضع إصدار في المجلد والبرنامج مفتوح: يظهر شريطه هنا ويُعلن للحاسبات المربوطة */
let seen = 0;
function watch() {
  let t = 0; try { t = fs.statSync(STATE).mtimeMs; } catch (e) { } if (!t || t === seen || busy) return; seen = t;
  const s = read(); if (!ahead(OWN, s)) return; if (St.ready !== s.cur.v) ready(s.cur); if (lan) lan.each().forEach(offer);
}
async function hear(d, o) {
  if (o.t === 'v') {
    const m = o.m, s = read(); if (!signed(m) || !fits(m) || cmp(m.v, OWN) <= 0 || (s.bad || []).includes(m.v) || !may(m.v) || s.cur && s.cur.v === m.v && whole(s.cur) || ahead(m.v, s)) return;
    if (want && want.d !== d && Date.now() - want.at < 60000) return; want = { d, m, at: Date.now() }; lan.post(d, { t: 'get', v: m.v });
  } else if (o.t === 'get') { const m = [newest(), mine()].find(x => x && x.v === o.v); if (m && whole(m)) lan.post(d, { t: 'file', v: m.v, b: zlib.gzipSync(fs.readFileSync(path.join(DIR, m.file))).toString('base64') }); }
  else if (o.t === 's') { if (site) site.learn(o.h); }   // عنوان الموقع وحده، لا أرقامه
  else if (o.t === 'file' && want && want.d === d && want.m.v === o.v) {
    const m = want.m; want = null; while (busy) await busy; if (!may(m.v) || ahead(m.v, read())) return;
    busy = take(m, async () => Buffer.from(String(o.b), 'base64'), true).catch(() => { St.err = 'file'; }).finally(() => { busy = null; }); await busy;
  }
}
function register(send, link, st) {
  site = st || null;
  if (link) { lan = link; link.up = offer; link.hear = (d, o) => { hear(d, o).catch(e => console.error('lan upd', e)); }; setInterval(() => link.each().forEach(offer), 60000); }
  setInterval(watch, 5000);
  tell = () => send('upd:ready', { ...St });
  ipcMain.on('upd:up', healthy); ipcMain.on('upd:get', e => { e.returnValue = { ...St }; }); ipcMain.handle('upd:check', async () => ({ ...await check() }));
  ipcMain.handle('upd:gate', async (e, g) => { gateSet(g); if (busy) await busy; return { ...await check() }; });
  ipcMain.on('upd:back', e => { let v = { ok: false }; try { v = back(); } catch (x) { } e.returnValue = v; }); ipcMain.on('upd:info', e => { let v = null; try { v = info(); } catch (x) { } e.returnValue = v; });
  setTimeout(check, 8000); setInterval(check, 30 * 60000);
}
module.exports = { pick, refuse, started, register };
