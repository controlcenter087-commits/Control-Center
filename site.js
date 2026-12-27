/* الموقع: الحصة المجهزة والأحمال التي لا تصل من RTU، للقراءة فقط.
   المستخدم يدخل بنفسه في نافذة الموقع (فيها رمز صورة). بعدها تبقى النافذة مخفية على صفحة العرض، ويُقرأ نصها كما يظهر، بلا طلبات إضافية: الصفحة تجدد نفسها.
   لا يُحفظ اسم ولا كلمة مرور. ويُمنع من هذه النافذة كل ما يعدّل بيانات الموقع. */
const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('path'), fs = require('fs');
const PART = 'persist:site-read', TEST = process.env.FEEDER_LIVE_TEST === '1', T = (a, b) => TEST ? b : a;
const EVERY = T(5000, 300), STALE = T(300000, 4000), RETRY = T(60000, 1500), LATE = 900000, HOME = '/DashboardAnbarCenter/Index', TAB = 'Real RTU';
let ask = false, win = null, disk = null, on = false, err = '', at = 0, data = null, sig = '', moved = 0, went = 0, timer = null, busy = false, quit = false, noted = '';
const saved = () => disk ? disk.get() : {}, keep = f => { const x = JSON.parse(JSON.stringify(disk.get())); f(x); return disk.set(x); };
/* العنوان: ما كتبه المستخدم، أو ملف وُضع على هذه الحاسبة. لا يُكتب في الكود */
const okHost = h => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h) || TEST && /^127\.0\.0\.1:\d+$/.test(h);
const host = () => { const h = saved().host || ''; if (h) return h; try { const x = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'updates', 'site.json'), 'utf8')).host; return okHost(x) ? x : ''; } catch (e) { return ''; } };
const base = () => (TEST ? 'http://' : 'https://') + host();
const mine = u => { try { const x = new URL(u); return !!host() && x.host.toLowerCase() === host().toLowerCase() && x.protocol === (TEST ? 'http:' : 'https:'); } catch (e) { return false; } };
const owns = (c, u) => !!win && !win.isDestroyed() && c === win.webContents && mine(u);

/* ---------- قراءة نص الصفحة ----------
   بطاقة لكل محطة: اسمها، ثم فولتيتها، ثم وقتها، ثم أسطر «اسم: قيمة». وبطاقتان للحسابات */
const NUM = /^-?\d+(?:\.\d+)?$/, KV = /^\d+(?:\/\d+)* ?KV$/i, CLOCK = /(\d\d)\/(\d\d)\/(\d{4}),? +(\d\d):(\d\d)(?::(\d\d))?/;
const G = [['q', /^Partial[-–\s]*Partial \(MW\)$/i], ['q', /^الحصة من حمل المحافظة$/], ['sup', /^Load From RTU$/i], ['sup', /^المجهز$/], ['dem', /^Load Demand$/i], ['dem', /^المطلوب$/], ['shed', /^Load Shedding$/i], ['shed', /^القطع$/], ['emg', /^Emergency Load$/i], ['grp', /^Groups? Workin\w*$/i], ['grp', /^المجاميع العاملة$/]];
function parse(text) {
  const L = String(text).split(/[\n\t]+/).map(s => s.replace(/[\s\u00a0]+/g, ' ').trim()).filter(Boolean).reduce((a, x) => { if (a.length && (/^[(:]/.test(x) && !NUM.test(a[a.length - 1]))) a[a.length - 1] += ' ' + x; else a.push(x); return a; }, []), cards = [], g = {}; let c = null;
  for (let i = 0; i < L.length; i++) {
    if (L[i + 1] && KV.test(L[i + 1]) && !NUM.test(L[i])) { cards.push(c = { st: L[i].toUpperCase(), at: 0, rows: [] }); i++; continue; }
    const t = CLOCK.exec(L[i]); if (t) { if (c && !c.at) c.at = new Date(+t[3], t[2] - 1, +t[1], +t[4], +t[5], +(t[6] || 0)).getTime(); continue; }
    let n = L[i].replace(/ *: *$/, ''), v = L[i + 1]; const one = /^(.*\S) *: *(-?\d+(?:\.\d+)?)$/.exec(L[i]); if (one) { n = one[1]; v = one[2]; } else if (!v || !NUM.test(v) || NUM.test(n)) continue; else i++;
    const k = G.find(x => x[1].test(n)); if (k) { if (g[k[0]] == null) g[k[0]] = +v; c = null; continue; }
    if (c && !/^Total$/i.test(n)) c.rows.push([n, +v]);
  }
  return { cards: cards.filter(x => x.rows.length), g };
}
/* ما لا يصل من RTU: محطات ليست في جهاز المركز، وسطور في محطة معروفة ليست من محولاتها */
const KNOWN = /^(HEET|RAMADI (EAST|WEST|NEW|NORTH|SOUTH)|JAZERIA|JAZEERA|KUBE)/;
function outside(p) {
  const o = [], now = Math.max(0, ...p.cards.map(c => c.at)), clean = s => s.replace(/[|,]/g, ' ').replace(/\s+/g, ' ').trim();
  p.cards.forEach(c => c.rows.forEach(([n, v]) => { const t = /^T[A-F]\b/i.test(n); if (KNOWN.test(c.st) && t) return; const old = !!c.at && now - c.at > LATE; o.push({ st: clean(c.st.replace(/\(.*$/, '')), n: clean(n.replace(/\([^)]*MVA\)?.*$/i, '')), v, old, t: c.at }); }));
  return o;
}
/* ---------- النافذة ---------- */
function ready() {
  const s = session.fromPartition(PART); if (ready.s === s) return; ready.s = s;
  /* تصفح الموقع وحده، ومعه ملفاته من مواقع أخرى (خطوط ومكتبات). وكل طلب يعدّل بياناته ممنوع عدا الدخول */
  s.webRequest.onBeforeRequest((d, cb) => { const nav = ['mainFrame', 'subFrame'].includes(d.resourceType); let p = ''; try { p = new URL(d.url).pathname; } catch (e) { } cb({ cancel: /^(file|ftp):/.test(d.url) || nav && !mine(d.url) && !/^about:/.test(d.url) || /^(PUT|DELETE|PATCH)$/.test(d.method) || mine(d.url) && !/^\/Account\//i.test(p) && (nav || d.method !== 'GET') && /(^|\/)(edit|create|delete|save|insert)/i.test(p) }); });
  s.setPermissionRequestHandler((w, p, cb) => cb(false)); s.on('will-download', e => e.preventDefault());
}
function make(parent, show) {
  ready(); const w = win = new BrowserWindow({ width: 1300, height: 820, show, parent, autoHideMenuBar: true, title: 'الموقع — للمشاهدة فقط', webPreferences: { partition: PART, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false } });
  w.setMenuBarVisibility(false); w.on('page-title-updated', e => e.preventDefault());
  w.on('close', e => { if (win === w && !quit && on) { e.preventDefault(); w.hide(); } });
  w.on('closed', () => { if (win === w) { win = null; halt(''); } });
}
const go = () => { went = moved = Date.now(); if (win && !win.isDestroyed()) win.loadURL(base() + HOME).catch(() => { }); };
function halt(e) { on = false; err = e; clearInterval(timer); timer = null; }
function run() { on = true; err = ''; clearInterval(timer); timer = setInterval(look, EVERY); }
/* قراءة ما هو ظاهر، كل نص في سطر. تبويب العرض «Real RTU» يُفتح وحده إن لم يكن مفتوحاً، ولا يُضغط غيره */
const READ = c => `(()=>{const o=[];let z=0;if(document.body){const w=document.createTreeWalker(document.body,4);while(w.nextNode()){const n=w.currentNode,e=n.parentElement,v=n.data.trim();if(!v||!e||/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(e.tagName)||!e.getClientRects().length)continue;z+=v.length;if(z>200000)break;o.push(v)}}const t=o.join('\\n'),r=/KV SIDE|GATE ?WAY/i.test(t);let b=0;if(${c}&&!r&&!/\\/Account\\//i.test(location.pathname)){const e=[...document.querySelectorAll('a,button,li,[role=tab]')].filter(x=>x.textContent.replace(/\\s+/g,' ').trim().toLowerCase()===${JSON.stringify(TAB.toLowerCase())}).pop();if(e){b=1;if(!window.__rt||Date.now()-window.__rt>20000){window.__rt=Date.now();e.click()}}}return{t,p:location.pathname,r,b}})()`;
async function look() {
  if (busy || !win || win.isDestroyed()) return; busy = true; const w = win;
  try {
    const n = Date.now(); if (!mine(w.webContents.getURL())) { if (n - went > RETRY && !w.webContents.isLoading()) { err = 'net'; go(); } return; }
    let x; try { x = await Promise.race([w.webContents.executeJavaScript(READ(ask || !w.isVisible())), new Promise((r, j) => setTimeout(j, 8000))]); } catch (e) { return; } if (win !== w || !x) return;
    if (/^\/Account\//i.test(x.p)) { err = 'login'; ask = true; if (keptOn()) keep(s => { s.in = false; }); return; }
    if (!x.r && x.p.toLowerCase() !== HOME.toLowerCase()) { if (n - went > T(8000, 500)) go(); return; }
    const p = parse(x.t), o = outside(p); if (!o.length && p.g.q == null) { if (n - went > RETRY) { err = 'page'; note(x.t); go(); } return; }
    const s = JSON.stringify([p.cards, p.g]); if (s !== sig) { sig = s; moved = n; } if (n - moved > STALE) { err = 'net'; go(); return; }   // توقفت الصفحة عن التجديد: تُحمّل من جديد
    if (ask && o.length) { ask = false; if (w.isVisible()) w.hide(); } if (!x.r && data && n - at < STALE) return;   // الصفحة تُحمّل: يبقى آخر ما قُرئ حتى يفتح التبويب
    err = o.length ? '' : 'tab'; at = moved; data = { g: p.g, o, st: p.cards.map(c => c.st) }; if (!keptOn()) keep(s => { s.in = true; s.host = host(); }); note(x.t);
  } finally { busy = false; }
}
const keptOn = () => !!saved().in;
/* نص الصفحة كما قُرئ، مرة في الساعة، على هذه الحاسبة وحدها: يُراجع منه ما لم يُفهم */
function note(t) { const k = new Date().toISOString().slice(0, 13) + (data ? 1 : 0); if (k === noted) return; noted = k; try { const d = path.join(app.getPath('userData'), 'live-log'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'website.txt'), String(t).slice(0, 30000)); } catch (e) { } }
function open(h, parent) {
  h = String(h || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, ''); if (!okHost(h)) return { ok: false, e: 'addr' };
  if (h !== host()) { stop(); data = null; } keep(s => { s.host = h; s.on = true; });
  if (!win || win.isDestroyed()) { make(parent, true); ask = true; go(); run(); if (!keptOn()) err = 'login'; } else { if (!mine(win.webContents.getURL())) go(); win.show(); win.focus(); if (!on) run(); }
  return { ok: true };
}
/* عند فتح البرنامج: إن بقيت جلسة الموقع مفتوحة تعود القراءة وحدها، وإلا يُطلب الدخول */
function auto(parent) { if (on || win || !saved().on || !host()) return false; make(parent, false); go(); run(); return true; }
function stop() { halt(''); const w = win; win = null; data = null; at = 0; sig = ''; if (w && !w.isDestroyed()) w.destroy(); return true; }
/* خلايا بصيغة خلايا الجهاز: المحطة، 33، اسم السطر، WEB */
function rows() {
  const seen = new Set(); if (!data) return []; return data.o.map(x => ({ k: [x.st, 33, x.n, 'WEB'].join('|'), st: x.st, kv: 33, bay: x.n, n: 'WEB', at, i: null, mw: x.old ? null : x.v, pf: null, raw: x.old ? null : x.v, iv: x.old, odd: false, ph: false })).filter(r => !seen.has(r.k) && seen.add(r.k));
}
const state = () => ({ on, err, at, host: host(), saved: !!saved().on, vis: !!win && !win.isDestroyed() && win.isVisible(), g: data ? data.g : null, rows: rows() });
function register(isMain, getWin, sealed) {
  disk = sealed('site.dat', () => ({ host: '', on: false, in: false }));
  const reg = (ch, bad, fn) => ipcMain.on('site:' + ch, (e, ...a) => { let v = bad; try { if (isMain(e)) v = fn(...a); } catch (x) { } e.returnValue = v; });
  reg('open', { ok: false }, h => open(h, getWin())); reg('auto', false, () => auto(getWin())); reg('state', null, state);
  reg('stop', false, () => { keep(s => { s.on = false; }); return stop(); });
  reg('forget', false, () => { stop(); disk.set({ host: '', on: false, in: false }); ready(); ready.s.clearStorageData().catch(() => { }); ready.s.clearCache().catch(() => { }); return true; });
}
module.exports = { register, owns, rows, stop, end: () => { quit = true; stop(); }, _parse: parse, _outside: outside };
