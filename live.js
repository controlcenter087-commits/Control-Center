/* القراءات الحية من صفحات القياسات في جهاز RTU، للقراءة فقط.
   بعد الدخول يقرأ البرنامج شجرة الجهاز مرة واحدة، ويأخذ منها روابط صفحات القياسات (hwTree_pdInfoMon) وحدها، ثم يعيد طلبها: GET فقط، طلب واحد في كل مرة، ولا يتبع أي رابط آخر.
   المعروض على الشاشة يُقرأ كل 5 ثوانٍ، ثم بقية الخلايا المطابقة بقدر ما يسمح به الجهاز، والبقية كل دقيقة. الجهاز نفسه يجدد حمل كل مغذٍ كل 34 ثانية تقريباً.
   الحساب يُحفظ مشفراً بحماية ويندوز (DPAPI) إذا طلب المستخدم، ولا يُسلَّم إلا لعنوان الجهاز. إذا رفضه الجهاز مرة واحدة تُمسح كلمة المرور ولا تُعاد، حتى لا يُقفل الحساب. */
const { app, BrowserWindow, ipcMain, session, shell, net } = require('electron');
const path = require('path'), fs = require('fs'), site = require('./site.js');
/* قارئ لكل جهاز، ولكل واحد جلسته وحسابه وعنوانه. ID: '' جهاز المركز، و'2' جهاز ثانٍ لمحطة لها RTU مستقل: تُقرأ عداداته وحدها، ويحفظ الأول قراءاته مع ملفه */
const boxes = [];
function reader(ID, peer) {
const PART = 'live-rtu' + ID, MAXP = 800, TEST = process.env.FEEDER_LIVE_TEST === '1', T = (a, b) => TEST ? b : a;
const HOT = T(5000, 700), COLD = T(60000, 2500), STEP = T(200, 40), WAIT = T(10000, 1500), LOAD = T(25000, 4000), BACK = T(5000, 400), BACKMAX = T(60000, 1500), SETTLE = T(1500, 200), RELOG = 3;
/* حاسبة يضبطها المطور تقرأ بالفاصل الذي اختاره، وترتاح بين الطلبات أكثر */
const gap = () => { const s = saved(); return s.rev && s.ev && !TEST ? s.ev * 1000 : HOT; }, step = () => gap() > HOT ? STEP * 2 : STEP;
const TREE = '/ABBRTU560/PrioI_HwTree', TREES = ID ? [TREE, '/ABBRTU540/PrioI_HwTree', '/ABBRTU520/PrioI_HwTree', '/ABBRTU500/PrioI_HwTree'] : [TREE];
let win = null, host = '', on = false, gen = 0, fails = 0, rel = 0, err = '', at = 0, hot = new Set(), box = null, disk = null;
const pages = new Map();   // رابط الصفحة ← { st, at, pts, hold: لا تُطلب قبله, skip, bad, lost, iv: معدل ما بين قراءتين }
const saved = () => disk ? disk.get() : {};
const keep = f => { if (!disk) return false; const x = JSON.parse(JSON.stringify(disk.get())); f(x); return disk.set(x); };

/* لا يُقبل إلا عنوان شبكة داخلية */
function priv(h) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?$/.exec(h); if (!m) return false;
  const [a, b, c, d] = m.slice(1, 5).map(Number); if ([a, b, c, d].some(x => x > 255) || (m[5] && !(+m[5] > 0 && +m[5] < 65536))) return false;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (TEST && a === 127);
}
const mine = u => { try { const x = new URL(u); return !!host && /^https?:$/.test(x.protocol) && x.host === host; } catch (e) { return false; } };
const owns = (c, u) => !!win && !win.isDestroyed() && c === win.webContents && mine(u);

/* ---------- قراءة نص الصفحة ---------- */
const plain = h => String(h).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(tr|p|div|h\d|li|table)>|<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;|&#160;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&amp;/gi, '&');
const Q = [['i1', 'I1'], ['i2', 'I2'], ['i3', 'I3'], ['kwh', 'KWH'], ['mx', 'MX MW'], ['mva', 'SM MVA'], ['mvar', 'SM MVAR'], ['mw', 'SM MW'], ['pf', 'SUM P.F']];
function parse(text) {
  const t = String(text).replace(/[ \t\r\u00a0]+/g, ' '), h = /(?:RTU\d+|IED): *([^\n]+)/.exec(t.slice(0, Math.max(0, t.search(/MFI:/)))), st = h ? h[1].trim() : '', pts = [], oth = [];
  // الاسم ثم القيمة وعلاماتها، ثم الوقت وعلاماته بين قوسين. القيمة لا تُعدّ حية مع: IV غير صالحة، NT غير محدّثة، SB بديلة، BL محجوبة. أما TIV فتعني أن وقت الجهاز غير مضبوط
  const re = /MFI:\s*([^\n]*?)\s+(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([A-Z][A-Z, ]*)?\s*\((\d{4}-\d\d-\d\d[^)\n]*)/g; let m;
  while ((m = re.exec(t))) {
    let n = m[1].trim(); if (st && n.startsWith(st + ' ')) n = n.slice(st.length + 1);
    const bad = /\b(IV|NT|SB|BL)\b/.test((m[3] || '') + ' ' + m[4]), odd = () => { if (oth.length < 300) oth.push({ n: n.replace(/[|,\s]+/g, ' ').trim(), v: +m[2], bad: ID || /\bDIRIS\b/.test(n) ? /\b(IV|NT|BL)\b/.test((m[3] || '') + ' ' + m[4]) : bad }); }, q = Q.find(x => n.endsWith(' ' + x[1])); if (!q) { odd(); continue; }
    const b = /^(\d+) ?KV ?(\S+) (.+)$/.exec(n.slice(0, -q[1].length - 1)); if (!b) { odd(); continue; }
    pts.push({ kv: +b[1], bay: b[2], n: b[3].trim(), q: q[0], v: +m[2], bad });
  }
  return { st, pts, oth };
}
const key = (st, x) => [st, x.kv, x.bay, x.n].join('|');
/* قياسات لا يعرف البرنامج صيغة اسمها: مفتاحها محطة الجهاز ثم الاسم. تُقرأ باستمرار التي اختارها المدير للحمل الكلي وحدها */
const okey = (st, x) => [String(st).replace(/[|,]/g, ' ').trim(), 0, 'X', x.n].join('|');
function others(all) { const o = new Map(); pages.forEach(p => (p.oth || []).forEach(x => { const k = okey(p.st || p.ost || '', x); if (!o.has(k) && (all || hot.has(k))) o.set(k, { k, st: p.st || p.ost || '', n: x.n, v: x.v, bad: x.bad, at: p.oat || 0 }); })); return [...o.values()]; }
/* الجهاز يعلّم قراءة سليمة بأنها غير صالحة للحظات، وHMI يبقي رقمها ظاهراً. إن كانت سليمة قبل أقل من ربع ساعة فرقمها الحالي يُعرض مع التنبيه (fl). أما الدائمة فتبقى بلا قراءة */
const okAt = new Map(), FLAG = T(900000, 3000), FLT = 'علّمها الجهاز غير صالحة';
/* عدادات DIRIS: كل عداد خلية كاملة (11 لخلايا K و33 لخلايا H)، بالمفتاح نفسه من أي جهاز وصلت.
   وحدة الحمل تخص العداد، فتُعرف من أكبر عداد معروف التيار: الحمل بين نصف وكامل ما يحمله التيار. وإلا فكل 100 تساوي 1 MW */
const MT = /^(?:(\S+) )?([KH]\d+) DIRIS (ACTIVE POWER|CURRENT PHASE ([ABC])|POWER FACTOR)$/, unit = new Map();
function mt(p, x) { const m = MT.exec(x.n); if (!m) return null; const h = p.st || p.ost || '', st = (m[1] || (/^DIRIS/i.test(h) ? '' : h)).replace(/[|,]/g, ' ').trim(); return st ? { k: [st, m[2][0] === 'H' ? 33 : 11, m[2], 'DIRIS'].join('|'), q: m[4] ? 'i' + m[4] : m[3][0] === 'A' ? 'mw' : 'pf' } : null; }
function meters() {
  const o = new Map(); pages.forEach(p => (p.oth || []).forEach(x => { const c = mt(p, x), at = p.oat || 0; if (!c) return; let r = o.get(c.k); if (!r) o.set(c.k, r = {}); if (!r[c.q] || r[c.q].at < at) r[c.q] = { v: x.v, bad: x.bad, at }; }));
  const L = [...o].filter(([, r]) => r.mw).map(([k, r]) => { const a = k.split('|'), is = ['iA', 'iB', 'iC'].filter(q => r[q] && !r[q].bad).map(q => r[q].v), i = is.length ? is.reduce((x, y) => x + y, 0) / is.length : null; return { k, st: a[0], kv: +a[1], bay: a[2], r, is, i, s: Math.sqrt(3) * a[1] * (i || 0) / 1000 }; });
  [...L].sort((a, b) => a.s - b.s).forEach(x => { const v = Math.abs(x.r.mw.v), d = x.s > .5 && v > 0 && [1, 10, 100, 1000, 1e6].find(d => v / d <= x.s * 1.15 && v / d >= x.s * .5); if (d) unit.set(x.st, d); });
  return L.map(({ k, st, kv, bay, r, is, i }) => { const v = r.mw.v / (unit.get(st) || 100), hi = is.length ? Math.max(...is) : 0; return { k, st, kv, bay, n: 'DIRIS', at: r.mw.at, i, mw: r.mw.bad ? null : v, pf: r.pf && !r.pf.bad ? r.pf.v : null, raw: v, iv: r.mw.bad, odd: !r.mw.bad && is.length > 0 && Math.abs(v) > Math.sqrt(3) * kv * hi / 1000 * 1.25 + .05, ph: hi > 20 && is.length > 1 && Math.min(...is) < hi * .05 }; });
}
/* خلايا هذا الجهاز ومعها عدادات الجهاز الثاني. ما وصل من الاثنين يؤخذ من جهازه نفسه ما دامت قراءته حديثة */
/* المصدر حاسبات السيطرة: لا اتصال بالجهاز، والخلايا ما وصل من حاسبة تقرأ منه. far: { why, lab, at, rows, oth } */
let far = null, farT = null; const farS = () => far && { why: far.why, lab: far.lab, at: far.at, n: far.rows.length }, farOn = () => !!far && far.rows.length > 0 && Date.now() - far.at < 120000;
function setFar(v) {
  if (!!far === v) return true; if (v) { stop(true); if (peer) peer.stop(); slot = 0; began = Date.now(); far = { why: '', lab: '', at: 0, rows: [], oth: [] }; farT = setInterval(() => { if (farOn()) { log(); count(); } }, 1000); return true; }
  clearInterval(farT); if (wait.length) flush(); store(); far = farT = null; err = ''; return true;
}
function putFar(o) {
  if (!far || !o || typeof o !== 'object') return false; far.why = ['srv', 'net', 'no', 'old', 'off'].includes(o.why) ? o.why : ''; if (!Array.isArray(o.r)) return true;
  const n = Date.now(), t = Math.min(n, +o.at || 0), num = v => typeof v === 'number' && isFinite(v) ? v : null, old = v => t - Math.max(0, num(v) || 0) * 1000, R = [];
  o.r.slice(0, 5000).forEach(a => { if (!Array.isArray(a) || typeof a[0] !== 'string' || a[0].length > 200) return; const k = a[0].split('|'), g = a[6] | 0; if (k.length !== 4 || k[3] === 'WEB') return; R.push({ k: a[0], st: k[0], kv: +k[1] || 0, bay: k[2], n: k[3], at: old(a[1]), i: num(a[2]), mw: num(a[3]), pf: num(a[4]), raw: num(a[5]), iv: !!(g & 1), fl: !!(g & 2), odd: !!(g & 4), ph: !!(g & 8) }); });
  far.oth = (Array.isArray(o.o) ? o.o : []).slice(0, 600).filter(a => Array.isArray(a) && typeof a[0] === 'string' && num(a[2]) != null).map(a => { const k = a[0].split('|'); return { k: a[0], st: k[0], n: k.slice(3).join('|'), v: a[2], bad: !!a[3], at: old(a[1]) }; });
  far.rows = R; far.at = t; far.lab = String(o.lab || '').slice(0, 60); return true;
}
function cells() { if (far) return far.rows.concat(site.rows()); const a = rows().concat(meters(), ID ? [] : site.rows()); if (!peer) return a; const m = new Map(a.map(r => [r.k, r])), n = Date.now(); peer.meters().forEach(r => { const c = m.get(r.k); if (!c || r.at > c.at || n - r.at < 60000) m.set(r.k, r); }); return [...m.values()]; }
/* خلية واحدة من نقاطها. القدرة تصل بالواط رغم أن اسم النقطة MW، فتُحوَّل ثم تُقارن بما يسمح به التيار والفولتية */
function rows() {
  const o = new Map();
  pages.forEach(p => p.pts.forEach(x => {
    const k = key(p.st, x); let r = o.get(k);
    if (!r) o.set(k, r = { k, st: p.st, kv: x.kv, bay: x.bay, n: x.n, at: p.at, v: {}, bad: {} });
    r.v[x.q] = x.v; if (x.bad) r.bad[x.q] = 1; r.at = Math.min(r.at, p.at);
  }));
  return [...o.values()].map(r => {
    const is = ['i1', 'i2', 'i3'].filter(q => r.v[q] != null && !r.bad[q]).map(q => r.v[q]), i = is.length ? is.reduce((a, b) => a + b, 0) / is.length : null;
    const hi = is.length ? Math.max(...is) : 0, mw = r.v.mw != null && !r.bad.mw ? r.v.mw / 1e6 : null, top = is.length ? Math.sqrt(3) * r.kv * Math.max(...is) / 1000 : null;
    if (mw != null) okAt.set(r.k, r.at); else if (r.v.mw != null && r.at - (okAt.get(r.k) || 0) < FLAG) {
      const a = ['i1', 'i2', 'i3'].map(q => r.v[q]).filter(v => v != null);
      return { k: r.k, st: r.st, kv: r.kv, bay: r.bay, n: r.n, at: r.at, i: a.length ? a.reduce((x, y) => x + y, 0) / a.length : null, mw: r.v.mw / 1e6, pf: r.v.pf, raw: r.v.mw / 1e6, iv: false, fl: true, odd: false, ph: false };
    }
    return { k: r.k, st: r.st, kv: r.kv, bay: r.bay, n: r.n, at: r.at, i, mw, pf: r.bad.pf ? null : r.v.pf, raw: r.v.mw != null ? r.v.mw / 1e6 : null, iv: r.v.mw != null && !!r.bad.mw, odd: mw != null && top != null && Math.abs(mw) > top * 1.25 + 0.05, ph: hi > 20 && is.length > 1 && Math.min(...is) < hi * .05 };
  });
}

/* ---------- الدخول ---------- */
// ما يُكتب باليد: محاولتان خاطئتان ثم يتوقف الطلب. الحساب المحفوظ: محاولة واحدة
const TRIES = 2; let tries = 0, pend = null, pno = false; const used = new Set();
function ask(cb, u) {
  if (box) { cb(); return; }   // مربع واحد في كل مرة
  const w = new BrowserWindow({ parent: win, modal: true, width: 420, height: 330, useContentSize: true, resizable: false, minimizable: false, maximizable: false, autoHideMenuBar: true, show: false, title: 'الدخول إلى الجهاز', webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false, preload: path.join(__dirname, 'live-login-preload.js') } });
  box = { w, val: null, again: tries > 0 }; w.once('ready-to-show', () => w.show());
  w.on('closed', () => { const v = box && box.val; box = null; if (v) { tries++; pend = { u: v[0], p: v[1], keep: v[2] }; used.add(u); cb(v[0], v[1]); } else { err = 'canc'; cb(); } });
  w.loadFile(path.join(__dirname, 'live-login.html'));
}
function login(e, c, d, a, cb) {
  if (!win || win.isDestroyed() || c !== win.webContents) return;   // القراءة الآلية لا تسلّم حساباً، وإعادة الدخول تمر من نافذة الجهاز وحدها
  e.preventDefault(); if (a.isProxy || a.host + ':' + a.port !== (host.includes(':') ? host : host + ':80')) { cb(); return; }
  const again = used.has(d.url), s = saved();
  if (again) { if (!pend && s.p) { keep(x => { x.p = ''; }); tries = Math.max(tries, 1); } pend = null; pno = true; }   // الرابط نفسه طلب الدخول مرة ثانية: لم يُقبل الحساب
  const v = pend || (s.host === host && s.p ? s : null);
  if (v && !again && used.size < 6) { used.add(d.url); cb(v.u, v.p); return; }
  if (!win.isVisible()) { err = pno ? 'pass1' : 'login'; cb(); return; }   // لا يظهر مربع من تلقاء نفسه
  if (tries >= TRIES) { err = 'pass'; cb(); return; }
  ask(cb, d.url);
}
/* قراءة ناجحة: الحساب مقبول، فيُحفظ إن طُلب ذلك */
function good() { tries = 0; fails = 0; pno = false; at = Date.now(); if (['net', 'login', 'none', 'tree'].includes(err)) err = ''; if (pend) { const v = pend; pend = null; if (v.keep && !keep(x => { x.host = host; x.u = v.u; x.p = v.p; x.auto = true; })) { keep(x => { x.p = ''; }); err = 'seal'; } } }

/* ---------- صفحات القياسات ---------- */
/* الصفحة تضيف POS إلى رابطها، فيوحَّد الرابط حتى لا تُحسب مرتين.
   NOSESSRETRIGGER=1 كما تفعل الصفحة نفسها: القراءة الآلية لا تمدد جلسة الدخول، فيبقى وقت انتهائها كما حدده الجهاز، ثم يدخل البرنامج من جديد */
function same(u, t) {
  let x; try { x = new URL(u, new URL(t || TREE, 'http://' + host)); } catch (e) { return ''; }
  if (!mine(x.href) || !/^\/[\w-]+\/hwTree_pdInfoMon$/.test(x.pathname) || !/^\d+$/.test(x.searchParams.get('IDNR') || '') || !/^\d+$/.test(x.searchParams.get('REF') || '') || x.searchParams.get('MODE') !== '1') return '';
  return x.origin + x.pathname + '?IDNR=' + x.searchParams.get('IDNR') + '&REF=' + x.searchParams.get('REF') + '&MODE=1&NOSESSRETRIGGER=1';
}
function links(h, t) { let n = 0; for (const m of String(h).replace(/&amp;/gi, '&').matchAll(/[\w./:-]*hwTree_pdInfoMon\?[\w=&%.-]+/g)) { const u = same(m[0], t); if (u) { n++; put(u); } } return n; }
function put(u) { if (pages.has(u)) return pages.get(u); if (pages.size >= MAXP) { err = 'max'; return null; } const p = { st: '', at: 0, pts: [], hold: 0, iv: 0, skip: saved().sv === 2 && (saved().skip || []).includes(u) && saved().host === host, bad: 0, lost: 0 }; pages.set(u, p); return p; }
const isMeter = p => (p.oth || []).some(x => ID ? /(^|\W)ACTIVE POWER/i.test(x.n) : !!mt(p, x));   // عداد في الجهاز الثاني، أو عداد DIRIS يمر عبر جهاز المركز
const isHot = p => p.pts.some(x => hot.has(key(p.st, x))) || isOth(p);
const inOth = (p, w) => (p.oth || []).some(x => { if (w.has(okey(p.st || p.ost || '', x))) return true; const c = mt(p, x); return !!c && w.has(c.k); }), isOth = p => inOth(p, hot);
/* ما تعرضه النوافذ المفتوحة الآن: صفحة القراءات وشجرة التغذية. يُنسى بعد 15 ثانية إن لم تكرره النافذة */
const looks = new Map(); let front = new Set();
function see() { const n = Date.now(); looks.forEach((x, k) => { if (x.t < n) looks.delete(k); }); front = new Set([...looks.values()].flatMap(x => x.a)); }
const isFront = p => front.size > 0 && (p.pts.some(x => front.has(key(p.st, x))) || inOth(p, front));
const due = p => Math.max(p.hold, p.at ? p.at + (isFront(p) ? gap() : isHot(p) ? gap() > HOT ? Math.min(COLD, gap() * 3) : HOT : COLD) : 0);
function fill(p, x) { const n = Date.now(); if (p.at && n - p.at < 180000) p.iv = p.iv ? p.iv * .7 + (n - p.at) * .3 : n - p.at; p.st = x.st; p.pts = x.pts; p.oth = x.oth; p.at = p.oat = n; p.hold = 0; p.skip = false; p.bad = p.lost = 0; good(); }
/* ما يفتحه المستخدم بنفسه في نافذة الجهاز يُؤخذ أيضاً */
let looking = false;
async function look() {
  if (looking || !win || win.isDestroyed() || !win.isVisible()) return; looking = true;
  try {
    for (const f of win.webContents.mainFrame.framesInSubtree) {
      if (!mine(f.url)) continue; let t = null;
      try { t = await f.executeJavaScript('[document.body?document.body.innerText:"",document.documentElement.outerHTML.slice(0,4e6)]'); } catch (e) { continue; }
      if (/MFI:/.test(t[0])) { const x = parse(t[0]), u = same(f.url), p = (x.pts.length || ID && x.oth.length) && u && put(u); if (p) { fill(p, x); if (!on) run(false); } }
      else if (!on && links(t[1], f.url)) run(false);
    }
  } finally { looking = false; }
}
/* ---------- جمع القراءات: ملف CSV لكل يوم على هذه الحاسبة، صف لكل خلية كل 5 دقائق ---------- */
const EACH = T(300000, 1500), FRESH = T(240000, 6000), DAYS = 60, dir = () => path.join(app.getPath('userData'), 'live-log');
let slot = 0, wait = [], kept = 0, keptErr = '';   // wait: صفوف لم تُكتب بعد لأن الملف مفتوح في Excel
const two = n => String(n).padStart(2, '0'), cell = v => { v = String(v); if (/^[=+@\t]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
function log() {
  const n = Date.now(), k = Math.floor(n / EACH); if (k === slot || (!slot && n - began < T(120000, 1000))) return; slot = k;   // أول دقيقتين لإكمال قراءة الصفحات
  const d = new Date(n), day = d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()), hm = two(d.getHours()) + ':' + two(d.getMinutes());
  const R = cells().filter(r => n - r.at < FRESH); if (!R.length) return;
  wait.push([day, R.map(r => [day, hm, r.st, r.kv, r.bay, r.n, r.mw == null ? '' : r.mw.toFixed(3), r.i == null ? '' : r.i.toFixed(1), r.iv ? 'غير صالحة' : r.fl ? FLT : r.mw == null ? 'بلا حمل' : r.odd ? 'لا تتفق مع التيار' : 'سليمة'].map(cell).join(',') + '\r\n').join('') + (far ? far.oth : others().concat(peer ? peer.others() : [])).filter(x => n - x.at < FRESH).map(x => [day, hm, ...x.k.split('|'), x.v, '', 'سليمة'].map(cell).join(',') + '\r\n').join('')]); if (wait.length > 288) wait.shift();
  flush();
}
function flush() {
  try {
    fs.mkdirSync(dir(), { recursive: true });
    while (wait.length) { const [day, t] = wait[0], f = path.join(dir(), 'قراءات_' + day + '.csv'), z = !fs.existsSync(f); fs.appendFileSync(f, (z ? '\ufeffالتاريخ,الوقت,محطة الجهاز,kV,الخلية,الاسم,MW,A,الحالة\r\n' : '') + t); wait.shift(); if (z) old(); }
    kept = Date.now(); keptErr = '';
  } catch (e) { keptErr = /EBUSY|EPERM|EACCES/.test(e.code) ? 'busy' : 'disk'; }
}
/* قراءات اليوم للخلايا المطلوبة من ملف اليوم، لمنحنى الحمل. يُقرأ ما أُضيف إلى الملف منذ المرة السابقة وحده */
let dc = { d: '', pos: 0, rest: '', t: new Map() };
const dayLn = (t, l) => { const c = l.split(','); if (c.length !== 9 || c[8] !== 'سليمة' && c[8] !== FLT || c[6] === '' || !/^\d\d:\d\d$/.test(c[1])) return; let m = t.get(c[1]); if (!m) t.set(c[1], m = new Map()); m.set([c[2], c[3], c[4], c[5]].join('|'), Math.abs(+c[6])); };
function dayOld(ks, d) { const t = new Map(); try { fs.readFileSync(path.join(dir(), 'قراءات_' + d + '.csv'), 'utf8').split(/\r?\n/).forEach(l => dayLn(t, l)); } catch (e) { } return { d, r: [...t].map(([q, m]) => [q, ks.map(k => m.has(k) ? m.get(k) : null)]) }; }
function day(ks) {
  const n = new Date(), d = n.getFullYear() + '-' + two(n.getMonth() + 1) + '-' + two(n.getDate()), f = path.join(dir(), 'قراءات_' + d + '.csv'); if (dc.d !== d) dc = { d, pos: 0, rest: Buffer.alloc(0), t: new Map() };
  try {
    const z = fs.statSync(f).size; if (z < dc.pos) dc = { d, pos: 0, rest: Buffer.alloc(0), t: new Map() };
    if (z > dc.pos) {
      const b = Buffer.alloc(z - dc.pos), h = fs.openSync(f, 'r'); let g = 0; try { g = fs.readSync(h, b, 0, b.length, dc.pos); } finally { fs.closeSync(h); } dc.pos += g;
      const a = Buffer.concat([dc.rest, b.subarray(0, g)]), e = a.lastIndexOf(10) + 1; dc.rest = a.subarray(e);
      a.subarray(0, e).toString('utf8').split(/\r?\n/).forEach(l => dayLn(dc.t, l));
    }
  } catch (e) { }
  return { d, r: [...dc.t].map(([t, m]) => [t, ks.map(k => m.has(k) ? m.get(k) : null)]) };
}
/* تُحذف الملفات الأقدم من 60 يوماً، من هذا المجلد وبهذا الاسم وحده */
function old() { const a = fs.readdirSync(dir()).filter(f => /^قراءات_\d{4}-\d\d-\d\d\.csv$/.test(f)).sort(); a.slice(0, Math.max(0, a.length - DAYS)).forEach(f => { try { fs.unlinkSync(path.join(dir(), f)); } catch (e) { } }); }
/* ---------- متوسط كل ساعة لكل خلية: عينة كل دقيقة. الدقائق التي لا حمل فيها تُعد مطفأة ولا تدخل في المتوسط ---------- */
const MIN = T(60000, 250), SAMPLE = T(150000, 6000), HOURS = 48; let H = null, tick = 0, wrote = 0;   // H: ساعة ← خلية ← [مجموع MW, دقائق الحمل, دقائق الإطفاء, أعلى قراءة]
const hf = () => path.join(app.getPath('userData'), 'live-hours.json'), hk = d => d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours());
const add = (h, k, mw, i, w) => { const o = H[h] = H[h] || {}, e = o[k] = o[k] || [0, 0, 0, 0], a = Math.abs(mw); if (a < 0.05 && !(i > 2)) e[2] += w; else { e[0] += a * w; e[1] += w; e[3] = Math.max(e[3], a); } };
function hours() {
  if (H) return H; H = {}; try { const x = JSON.parse(fs.readFileSync(hf(), 'utf8')); if (x && typeof x === 'object' && !Array.isArray(x)) H = x; } catch (e) { }
  /* ساعات ليس لها متوسط بعد، تُؤخذ من ملفات القراءات المحفوظة: صف كل 5 دقائق */
  try {
    const n = Date.now(), had = new Set(Object.keys(H)), days = new Set([n - 864e5, n].map(t => hk(new Date(t)).slice(0, 10)));
    days.forEach(d => { const f = path.join(dir(), 'قراءات_' + d + '.csv'); if (!fs.existsSync(f)) return; fs.readFileSync(f, 'utf8').split(/\r?\n/).slice(1).forEach(l => { const c = l.split(','); if (c.length !== 9 || c[8] !== 'سليمة' || c[6] === '') return; const h = c[0] + ' ' + c[1].slice(0, 2); if (had.has(h) || h < hk(new Date(n - 24 * 36e5))) return; add(h, [c[2], c[3], c[4], c[5]].join('|'), +c[6], +c[7], 5); }); });
  } catch (e) { }
  return H;
}
function count() {
  const n = Date.now(), k = Math.floor(n / MIN); if (k === tick) return; tick = k; hours(); const h = hk(new Date(n));
  cells().forEach(r => { if (r.mw != null && !r.iv && !r.fl && !r.odd && !r.ph && n - r.at < SAMPLE) add(h, r.k, r.mw, r.i, 1); });
  if (n - wrote > T(300000, 1000)) store();
}
function store() { if (!H) return; wrote = Date.now(); const K = Object.keys(H).sort(); K.slice(0, Math.max(0, K.length - HOURS)).forEach(k => { delete H[k]; }); try { const f = hf(); fs.writeFileSync(f + '.tmp', JSON.stringify(H)); fs.renameSync(f + '.tmp', f); } catch (e) { } }
async function find(g) {
  let n = 0; for (const t of TREES) { const r = await get('http://' + host + t); if (g !== gen) return; if (r.t) n = links(r.t, t); if (n || r.e === 'net') break; }
  if (!n) (saved().host === host && saved().pages || []).forEach(u => { if (same(u) === u && put(u)) n++; });
  else scanAt = Date.now();
}
/* البحث عن صفحات جديدة: قراءة شجرة الجهاز مرة كل 6 ساعات، أو عند الطلب مع إعادة تجربة الصفحات المتروكة */
let scan = false, scanAt = 0; const RESCAN = T(6 * 3600000, 4000);

function ready() {
  const s = session.fromPartition(PART);   // بلا persist: لا يُكتب شيء على القرص
  if (ready.s === s) return s; ready.s = s;
  s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !(mine(d.url) || /^(data|blob|about|devtools):/.test(d.url)) }));
  s.setPermissionRequestHandler((w, p, cb) => cb(false)); s.on('will-download', e => e.preventDefault());
  return s;
}
/* إخفاء النافذة مع صفحة فارغة، فلا تستمر صفحات الجهاز بتحديث نفسها في الخلفية */
function rest() { if (!win || win.isDestroyed()) return; win.hide(); win.loadURL('about:blank').catch(() => { }); }
let eye = null, quit = false, fresh = false;   // fresh: فتح المستخدم النافذة ولم تبدأ القراءة بعد
function make(parent, show) {
  ready(); const w = win = new BrowserWindow({ width: 1250, height: 800, show, parent, autoHideMenuBar: true, title: 'صفحة الجهاز — للمشاهدة فقط', webPreferences: { partition: PART, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  w.setMenuBarVisibility(false); w.on('page-title-updated', e => e.preventDefault());
  w.on('close', e => { if (win === w && !quit && (on || pages.size)) { e.preventDefault(); rest(); } });   // تبقى الجلسة مفتوحة للقراءة
  w.on('closed', () => { if (win === w) { win = null; clearInterval(eye); eye = null; if (on) halt('win'); } });
  clearInterval(eye); eye = setInterval(look, T(1000, 200));
}
/* تحميل الصفحة الأولى للجهاز، ومعها الدخول. '' نجح */
async function enter(ms) {
  const w = win; if (!w || w.isDestroyed()) return 'win'; used.clear(); pno = false; if (['pass', 'pass1', 'canc', 'login'].includes(err)) err = '';
  let code = 0; const nav = (e, u, c) => { if (mine(u)) code = c; }; w.webContents.on('did-navigate', nav);
  let ok = false; try { ok = await Promise.race([w.loadURL('http://' + host + '/').then(() => true, () => code > 0), nap(ms).then(() => false)]); } finally { if (!w.isDestroyed()) w.webContents.removeListener('did-navigate', nav); }
  if (win !== w || w.isDestroyed()) return 'win'; if (code === 401 || code === 403) return ['pass', 'pass1', 'canc'].includes(err) ? err : 'login'; if (!ok || code >= 400) { if (!w.isVisible()) w.webContents.stop(); return 'net'; }
  await nap(SETTLE); if (win !== w || w.isDestroyed()) return 'win'; if (!w.isVisible()) rest(); return '';
}
/* المستخدم يفتح صفحة الجهاز. بعد الدخول تبدأ القراءة وحدها، وتختفي النافذة إذا وُجدت الصفحات */
function open(h, parent) {
  if (far) return { ok: false, e: '' }; h = String(h || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, ''); if (!priv(h)) return { ok: false, e: 'addr' };
  if (h !== host) { stop(true); host = h; }
  if (on && win && !win.isDestroyed()) { if (!mine(win.webContents.getURL())) win.loadURL('http://' + host + '/').catch(() => { }); win.show(); win.focus(); return { ok: true }; }   // القراءة مستمرة والنافذة مفتوحة
  if (box) { box.w.focus(); return { ok: true }; }
  if (!win || win.isDestroyed()) { make(parent, true); tries = 0; } else { win.show(); win.focus(); }
  err = ''; fresh = true; const w = win;
  enter(600000).then(r => { if (win !== w || on) return; if (r) { err = r; return; } run(false); });
  return { ok: true };
}

/* ---------- القراءة المستمرة ---------- */
const nap = ms => new Promise(r => setTimeout(r, ms));
async function get(u) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), WAIT);
  try {
    const r = await ready().fetch(u, { method: 'GET', credentials: 'include', cache: 'no-store', redirect: 'follow', signal: c.signal });
    if (!r.ok) return { e: r.status === 401 || r.status === 403 ? 'login' : 'page' };
    return mine(r.url || u) ? { t: await r.text() } : { e: 'login' };
  } catch (e) { return { e: 'net' }; } finally { clearTimeout(t); }
}
async function one(u, p, g) {
  const r = await get(u); if (g !== gen) return ''; if (r.e) return r.e;
  const x = parse(plain(r.t)); if (x.pts.length && (!p.st || x.st === p.st)) { fill(p, x); return ''; }
  if (/Monitoring Information/i.test(r.t) && x.oth.length) { p.oth = x.oth; p.ost = x.st; p.oat = Date.now(); if (isOth(p) || isMeter(p)) { fill(p, x); return ''; } }
  if (/Monitoring Information/i.test(r.t) && !p.at) { p.skip = true; good(); return ''; }   // صفحة إشارات لا قياسات أحمال: لا تُطلب بعدها
  return 'login';   // صفحة أخرى: انتهت الجلسة غالباً
}
/* المعروض أولاً ثم المطابق ثم البقية، ولكل منها دور حتى لا تبقى صفحة بلا قراءة */
let turn = 0; const ORD = [[0, 1, 2], [0, 1, 2], [1, 0, 2], [0, 1, 2], [1, 2, 0], [2, 0, 1]];
function next() {
  const n = Date.now(), b = [null, null, null]; see();
  pages.forEach((p, u) => { if (p.skip) return; const d = due(p); if (d > n) return; const c = !p.at || isFront(p) ? 0 : isHot(p) ? 1 : 2;   // ما لم يُقرأ بعد يُقرأ أولاً
    if (!b[c] || d < b[c][2]) b[c] = [u, p, d]; });
  const c = ORD[turn % 6].find(x => b[x]); if (c === undefined) return null; turn++; return b[c];
}
async function loop(g, need) {
  while (g === gen) {
    if (!ID) { log(); count(); }
    if (need) {
      const r = await enter(LOAD); if (g !== gen) return;
      if (r === 'net') { err = 'net'; await nap(Math.min(BACKMAX, BACK * 2 ** Math.min(fails++, 6))); continue; }
      if (r) { halt(r); return; }
    }
    if (need || fresh) { await find(g); if (g !== gen) return; if (!pages.size) { halt('tree'); return; } if (fresh && pages.size > 1) rest(); need = fresh = false; tell(); }
    if (scan || scanAt && Date.now() - scanAt > RESCAN) { if (scan) pages.forEach(p => { if (p.skip) { p.skip = false; p.bad = p.lost = 0; } }); scan = false; scanAt = Date.now(); await find(g); if (g !== gen) return; await nap(STEP); continue; }
    const q = next(); if (!q) { await nap(T(200, 50)); continue; }
    const [u, p] = q, t0 = Date.now(), e = await one(u, p, g); if (g !== gen) return;
    if (!e) { rel = 0; if (++loop.n % 20 === 0) tell(); }
    else if (e === 'login') {
      if (++p.lost > 1 && rel) { p.skip = true; rel = 0; continue; }   // الدخول سليم وهذه الصفحة وحدها لم تعد تعطي قياسات
      if (++rel > RELOG || !(pend || saved().p && saved().host === host)) { halt('login'); return; }
      if (win && !win.isDestroyed() && win.isVisible()) rest(); await nap((rel - 1) * BACK * 6); need = true; continue;
    } else { p.hold = Date.now() + COLD; if (e === 'page' && ++p.bad > 2) p.skip = true; err = 'net'; await nap(Math.min(BACKMAX, BACK * 2 ** Math.min(fails++, 6))); continue; }
    const d = Date.now() - t0; await nap(Math.max(step() - d, d / 2, 50));   // طلب واحد في كل مرة، ويرتاح الجهاز بعده نصف مدة رده على الأقل، فإذا أبطأ أبطأ البرنامج معه
  }
}
loop.n = 0;
/* تُحفظ الروابط حتى تبدأ القراءة في المرة القادمة دون بحث طويل */
function tell() { if (saved().host !== host || !saved().p) return; const P = [...pages], a = P.filter(([, p]) => p.at).map(([u]) => u), b = P.filter(([, p]) => p.skip && !p.at && !p.bad && !p.lost).map(([u]) => u); if (a.length && JSON.stringify([a, b]) !== JSON.stringify([saved().pages, saved().skip])) keep(x => { x.pages = a; x.skip = b; x.sv = P.some(([, p]) => !p.at && !p.skip && !p.bad && !p.lost) ? 0 : 2; }); }
let began = 0;
function run(need) { on = true; slot = 0; began = Date.now(); fails = rel = 0; if (err !== 'seal') err = ''; loop(++gen, need); }
/* الدخول والقراءة بالحساب المحفوظ، بلا نافذة */
function boot(parent) { const s = saved(); if (far || !s.p || !priv(s.host || '')) return false; if (host !== s.host) { stop(true); host = s.host; } if (!win || win.isDestroyed()) make(parent, false); run(true); return true; }
function start(parent) {
  if (far) return { ok: false, e: '' }; if (on) return { ok: true }; let ok = false;
  if (saved().p) { keep(x => { x.auto = true; }); ok = boot(parent); } else if (pages.size && win && !win.isDestroyed()) { rest(); run(false); ok = true; }
  if (!ok) err = 'none'; return ok ? { ok: true } : { ok: false, e: 'none' };
}
/* إعداد المطور لهذه الحاسبة. null: أُلغي السماح، فتتوقف القراءة ويُمسح ما أرسله. حساب كتبه المستخدم هنا بنفسه لا يُمسح */
const BLANK = () => ({ host: '', u: '', p: '', auto: false, pages: [], skip: [] });
function cfg(o) {
  const s = saved(); if (!o) { if (!s.rev) return true; stop(true); disk.set(BLANK()); return true; }
  const { rev, host: h, u, p, ev } = o; if (!Number.isInteger(rev) || rev < 1 || ![5, 10, 30].includes(ev) || typeof h !== 'string' || !priv(h) || typeof u !== 'string' || !u || typeof p !== 'string' || !p) return false;
  if (s.rev && s.host === h && s.u === u && s.p === p) return keep(x => { x.rev = rev; x.ev = ev; });   // الحساب نفسه: لا يُعاد الدخول
  stop(true); err = ''; if (disk.set(Object.assign(BLANK(), { host: h, u, p, auto: true, rev, ev }, s.host === h ? { pages: s.pages || [], skip: s.skip || [], sv: s.sv } : {}))) return true;
  disk.set(BLANK()); err = 'seal'; return false;
}
/* توقف القراءة وحدها. e سبب التوقف ويبقى ظاهراً */
function halt(e) { if (!ID) { if (wait.length) flush(); store(); } on = false; gen++; err = e || ''; }
/* الإيقاف الكامل: تُغلق نافذة الجهاز وتُمسح الجلسة. الحساب المحفوظ يبقى */
function stop(all) { halt(''); if (all) { tell(); if (box && !box.w.isDestroyed()) box.w.destroy(); const w = win; win = null; clearInterval(eye); eye = null; pages.clear(); at = 0; pend = null; tries = 0; used.clear(); if (w && !w.isDestroyed()) w.destroy(); if (ready.s) { ready.s.clearStorageData().catch(() => { }); ready.s.clearAuthCache().catch(() => { }); } } return true; }
const avg = f => { const a = [...pages.values()].filter(p => !p.skip && p.iv && f(p)); return a.length ? Math.round(a.reduce((x, p) => x + p.iv, 0) / a.length) : 0; };
const state = () => { if (far) return { on: farOn(), err: '', at: far.at, host: saved().host || '', saved: !!saved().p, rev: saved().rev || 0, user: '', win: false, vis: false, all: 0, left: 0, kept, keptErr, scan: 0, fast: 0, slow: 0, oth: far.oth, noT: false, pages: [], rows: cells(), far: farS() }; const P = [...pages.values()], s = saved(), v = P.filter(p => !p.skip); return { on, err, at, host: host || s.host || '', saved: !!s.p, rev: s.rev || 0, user: s.p ? s.u : '', win: !!win && !win.isDestroyed(), vis: !!win && !win.isDestroyed() && win.isVisible(), all: P.length, left: v.filter(p => !p.at).length, kept, keptErr, scan: scanAt, fast: avg(isFront), slow: avg(p => !isFront(p) && isHot(p)), oth: others(true).slice(0, 1500), noT: err === 'tree', pages: v.filter(p => p.at).map(p => ({ st: p.st, n: p.pts.length, at: p.at })), rows: cells() }; };

/* أوامر الجهاز الثاني، وجهاز المركز يحمل بقية القنوات */
function second(isMain, getWin, sealed) {
  disk = sealed('live2.dat', () => BLANK()); app.on('login', login); boxes.push(() => ({ box, host }));
  const reg = (ch, bad, fn) => ipcMain.on('live2:' + ch, (e, ...a) => { let v = bad; try { if (isMain(e)) v = fn(...a); } catch (x) { } e.returnValue = v; });
  reg('open', { ok: false }, h => open(h, getWin())); reg('start', { ok: false }, () => start(getWin())); reg('stop', false, () => { keep(x => { x.auto = false; }); return stop(true); });
  reg('forget', false, () => { stop(true); return disk.set(BLANK()); }); reg('scan', false, () => { if (!on) return false; scan = true; return true; }); reg('state', null, state);
}
const setHot = a => { hot = new Set(a); pages.forEach(p => { if (p.skip && isOth(p)) p.skip = false; }); }, setLook = (k, x) => { looks.set(k, x); }, auto = w => !on && !win && saved().auto === true && boot(w);
function register(isMain, getWin, sealed) {
  disk = sealed('live.dat', () => ({ host: '', u: '', p: '', auto: false, pages: [], skip: [] }));
  app.on('login', login);
  boxes.push(() => ({ box, host })); const boxOf = e => boxes.map(f => f()).find(x => x.box && !x.box.w.isDestroyed() && e.sender === x.box.w.webContents) || { box: null, host: '' };
  ipcMain.handle('lvl:get', e => { const { box, host } = boxOf(e); return { again: !!box && box.again, host }; });
  ipcMain.on('lvl:done', (e, v) => { const { box } = boxOf(e); if (!box) return; if (Array.isArray(v) && typeof v[0] === 'string' && typeof v[1] === 'string' && v[0]) box.val = [v[0], v[1], v[2] === true]; box.w.close(); });
  const reg = (ch, bad, fn) => ipcMain.on(ch, (e, ...a) => { let v = bad; try { if (isMain(e)) v = fn(...a); } catch (x) { } e.returnValue = v; });
  reg('live:open', { ok: false }, h => open(h, getWin())); reg('live:start', { ok: false }, () => start(getWin()));
  reg('live:auto', false, () => { if (far) return false; if (peer) peer.auto(getWin()); return !on && !win && (saved().auto === true || !!saved().rev) && boot(getWin()); });
  reg('live:hot', false, a => { a = Array.isArray(a) ? a.map(String) : []; setHot(a); if (peer) peer.setHot(a); return true; });
  reg('live:stop', false, () => { keep(x => { x.auto = false; }); return stop(true); });
  reg('live:forget', false, () => { stop(true); return disk.set(BLANK()); });
  reg('live:cfg', false, cfg);
  reg('live:logs', false, () => { fs.mkdirSync(dir(), { recursive: true }); shell.openPath(dir()); return true; });
  reg('live:scan', false, () => { if (!on) return false; scan = true; return true; }); reg('live:state', null, state); reg('live:hours', null, hours);
  /* شجرة التغذية تفتح في نافذة مستقلة: تقرأ القيم وتخبر بما تعرضه، ولا تتحكم بالقراءة */
  reg('live:far', false, v => setFar(v === true)); reg('live:farPut', false, putFar);
  const own = e => { try { return /^file:\/\/[^?#]*\/app\.html([?#]|$)/.test(e.sender.getURL()); } catch (x) { return false; } };
  /* الخريطة: ملف واحد على هذه الحاسبة، لا يُرفع ولا يدخل في المزامنة */
  const geo = () => path.join(app.getPath('userData'), 'geo-map.json');
  ipcMain.on('live:map', e => { let v = ''; if (own(e)) for (const f of [geo(), path.join(app.getPath('userData'), 'updates', 'geo-map.json')]) try { v = fs.readFileSync(f, 'utf8'); break; } catch (x) { } e.returnValue = v; });
  ipcMain.on('live:mapPut', (e, t) => { let v = false; try { if (own(e) && typeof t === 'string' && t.length < 4e7 && JSON.parse(t).v === 1) { fs.writeFileSync(geo() + '.tmp', t); fs.renameSync(geo() + '.tmp', geo()); v = true; } } catch (x) { } e.returnValue = v; });
  ipcMain.on('live:day', (e, a, d) => { let v = null; try { if (own(e) && Array.isArray(a)) { const k = a.slice(0, 600).map(String); v = /^\d{4}-\d\d-\d\d$/.test(d || '') ? dayOld(k, d) : day(k); } } catch (x) { } e.returnValue = v; });
  /* ما تعلمه البرنامج من أحمال المغذيات: ملف واحد على هذه الحاسبة. النافذة الرئيسية تكتبه، وصفحته تقرؤه */
  const lf = () => path.join(app.getPath('userData'), 'live-learn.json'); let lt = null, ld = false; const lw = () => { if (!ld || !lt) return; try { fs.writeFileSync(lf() + '.tmp', lt); fs.renameSync(lf() + '.tmp', lf()); ld = false; } catch (x) { } };
  ipcMain.on('live:learn', e => { let v = ''; if (own(e)) { if (lt == null) try { lt = fs.readFileSync(lf(), 'utf8'); } catch (x) { lt = ''; } v = lt; } e.returnValue = v; });
  reg('live:learnPut', false, (t, w) => { if (t.length > 6e6 || JSON.parse(t).v !== 1) return false; lt = t; ld = true; if (w) lw(); return true; }); app.on('before-quit', lw);
  /* نسب أحمال كل شهر: ملف لكل شهر على هذه الحاسبة. '' تعيد أسماء الأشهر المحفوظة */
  const mf = m => path.join(app.getPath('userData'), 'live-month', m + '.json'), mok = m => /^\d{4}-\d\d$/.test(m), mc = new Map();
  ipcMain.on('live:mon', (e, m) => { let v = ''; try { if (own(e)) { if (m === '') v = JSON.stringify(fs.readdirSync(path.dirname(mf('x'))).map(f => f.replace(/\.json$/, '')).filter(mok)); else if (mok(m)) { if (!mc.has(m)) mc.set(m, fs.readFileSync(mf(m), 'utf8')); v = mc.get(m); } } } catch (x) { } e.returnValue = v; });
  reg('live:monPut', false, (m, t) => { if (!mok(m) || t.length > 6e6 || JSON.parse(t).v !== 1) return false; fs.mkdirSync(path.dirname(mf(m)), { recursive: true }); fs.writeFileSync(mf(m) + '.tmp', t); fs.renameSync(mf(m) + '.tmp', mf(m)); mc.set(m, t); return true; });
  /* درجات حرارة الرمادي بالساعة، من خدمة طقس مفتوحة (open-meteo). الطلب نفسه من كل حاسبة: موقع المدينة وحده، ولا يُرسل أي شيء من البرنامج */
  const WURL = TEST && process.env.FEEDER_TEMP_URL || 'https://api.open-meteo.com/v1/forecast?latitude=33.42&longitude=43.30&hourly=temperature_2m&past_days=2&forecast_days=2&timezone=Asia%2FBaghdad'; let wt = { at: 0, h: {} }, wn = 0;
  const wf = () => path.join(app.getPath('userData'), 'live-temp.json'); try { const x = JSON.parse(fs.readFileSync(wf(), 'utf8')); if (x && x.h && typeof x.h === 'object') wt = { at: +x.at || 0, h: x.h }; } catch (x) { }
  async function warm() {
    const n = Date.now(); if (n < wn || n - wt.at < 36e5) return; wn = n + 6e5;
    try { const r = await net.fetch(WURL, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000) }); if (!r.ok) return; const j = JSON.parse((await r.text()).slice(0, 2e5)), a = j.hourly.time, b = j.hourly.temperature_2m, h = {}; a.forEach((t, i) => { const m = /^(\d{4}-\d\d-\d\d)T(\d\d):00$/.exec(t), v = b[i]; if (m && typeof v === 'number' && v > -30 && v < 65) h[m[1] + ' ' + m[2]] = v; }); if (!Object.keys(h).length) return; wt = { at: n, h }; fs.writeFileSync(wf(), JSON.stringify(wt)); } catch (x) { }
  }
  ipcMain.on('live:temp', e => { let v = null; if (own(e)) { v = wt; if (isMain(e)) warm(); } e.returnValue = v; });
  ipcMain.on('live:rows', e => { e.returnValue = own(e) ? far ? { on: farOn(), rows: cells(), oth: far.oth, far: farS() } : { on, rows: cells(), oth: others().concat(peer ? peer.others() : []) } : null; });
  ipcMain.on('live:look', (e, w, a) => { if (own(e) && Array.isArray(a)) { const k = e.sender.id + ':' + String(w).slice(0, 9), x = { t: Date.now() + 15000, a: a.slice(0, 600).map(String) }; setLook(k, x); if (peer) peer.setLook(k, x); } e.returnValue = true; });
}
return { register, second, owns, others, meters, auto, setHot, setLook, stop: () => { if (!ID) setFar(false); return stop(true); }, end: () => { if (!ID) setFar(false); quit = true; stop(true); }, _parse: parse, _plain: plain, _priv: priv };
}
const two = reader('2', null), one = reader('', two);
module.exports = { register: (...a) => { two.second(...a); one.register(...a); }, owns: (c, u) => one.owns(c, u) || two.owns(c, u), stop: () => { two.stop(); return one.stop(); }, end: () => { two.end(); one.end(); }, _parse: one._parse, _plain: one._plain, _priv: one._priv };
