// تثبيت 1.7.1: pre = نسخة احتياطية وفحص معزول، post = فحص البرنامج المثبّت، undo = إرجاع البرنامج والبيانات
process.noAsar = true;
const fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const MODE = process.argv[2], WIN = process.platform === 'win32', ROOT = path.dirname(__dirname);
const { _electron } = require(path.join(__dirname, 'node_modules', 'playwright-core'));
const BASE = WIN ? path.join(process.env.LOCALAPPDATA, 'Programs', 'FeederControl') : process.env.FT_BASE;
const REAL = WIN ? path.join(process.env.APPDATA, 'FeederControl') : path.join(process.env.FT_APPDATA, 'FeederControl');
const ASAR = path.join(BASE, 'resources', 'app.asar'), NEWA = path.join(__dirname, 'app-1.7.1.bin'), TEST = path.join(ROOT, 'app-test'), TD = path.join(ROOT, 'test-data');
const RF = path.join(ROOT, 'result.json'), LAST = path.join(ROOT, 'last-backup.json');
const NOCOPY = new Set(['Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache', 'Crashpad', 'lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket', 'DevToolsActivePort']);
let R = { phase: MODE, started: new Date().toISOString(), tests: [], info: {} };
if (MODE !== 'pre') try { R = Object.assign(JSON.parse(fs.readFileSync(RF, 'utf8')), { phase: MODE }); } catch (e) { }
const save = () => { fs.writeFileSync(RF, JSON.stringify(R, null, 1)); };
const ok = (g, n, c, x) => { R.tests.push({ g, n, ok: !!c, x: x === undefined ? '' : String(x).slice(0, 500) }); save(); return !!c; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 20000) => { const t = Date.now(); for (; ;) { let v; try { v = await f(); } catch (e) { } if (v || Date.now() - t > ms) return v; await sleep(300); } };
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const walk = (d, o = [], r = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (!r && NOCOPY.has(e.name)) continue; const q = path.join(r, e.name); if (e.isDirectory()) walk(path.join(d, e.name), o, q); else if (e.isFile() && e.name !== 'LOCK') o.push(q); } return o; };
const hashes = d => { const o = {}; walk(d).forEach(f => { o[f] = sha(path.join(d, f)); }); return o; };
const copy = (a, b, list) => list.forEach(f => { const t = path.join(b, f); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(path.join(a, f), t); });
const same = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]);

const errs = [];
async function launch(dir, asar, data) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.FEEDER_DATA_ROOT;
  if (data) env.FEEDER_DATA_ROOT = data; else if (!WIN) env.FEEDER_DATA_ROOT = path.dirname(REAL);
  const net = ['--proxy-server=127.0.0.1:9', ...(process.env.FT_ARGS || '').split(' ').filter(Boolean)]; // لا اتصال بالإنترنت أثناء الفحص
  const app = await _electron.launch({ executablePath: path.join(dir, WIN ? 'FeederControl.exe' : 'electron'), args: WIN ? net : ['--no-sandbox', ...net, asar], env, timeout: 60000 });
  const p = await app.firstWindow(); p.setDefaultTimeout(20000);
  p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept().catch(() => { }));
  await p.waitForSelector('#login input'); await sleep(1500);
  return { app, p, ver: await app.evaluate(({ app }) => app.getVersion()), ud: await app.evaluate(({ app }) => app.getPath('userData')),
    close: async () => { const pr = app.process(), gone = new Promise(r => { if (pr.exitCode !== null) r(1); else pr.once('exit', () => r(1)); }); await app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows().forEach(w => w.close()), 50); }).catch(() => { }); if (!await Promise.race([gone, sleep(15000)])) await app.close().catch(() => { }); await sleep(1200); } };
}
// ما يجب ألا يتغير: يُقرأ من البرنامج نفسه
const snap = x => x.p.evaluate(() => {
  const nm = a => (a || []).map(z => z.name), A = getArc(), ms = [...new Set(A.map(a => String(a.date).slice(0, 7)))]; let hours = 0;
  ms.forEach(m => { const [y, k] = m.split('-').map(Number); monthMatrix(y, k).hrs.forEach(h => (h || []).forEach(v => { if (v != null) hours++; })); });
  const lk = S.stations.map(s => [s.srcFrom || '', (s.trs || []).map(t => [t.type, t.l33 || '', t.af || '', t.s132 || '', (t.fd || []).join()])]);
  return { names: JSON.stringify([nm(S.stations), nm(S.lines), nm(S.l33), nm(S.l132), nm(S.st400)]), feeders: JSON.stringify(S.feeders.concat(S.hidF || []).map(f => [f.uid, f.n, f.s, f.g, f.load])), rows: JSON.stringify(S.rows), date: S.date, links: JSON.stringify(lk), ntf: JSON.stringify(S.ntf || []), maint: (S.maint || []).length,
    archive: localStorage['feederApp.archive.v1'] || '', loads: localStorage['feederApp.loads.v1'] || '', users: JSON.stringify(JSON.parse(localStorage['feederApp.users.v1'] || '[]').map(u => [u.u, u.name, u.role, u.hash])), hours, count: { stations: S.stations.length, feeders: S.feeders.length, days: A.length, users: JSON.parse(localStorage['feederApp.users.v1'] || '[]').length } };
});
const LAB = { names: 'أسماء المحطات والخطوط والمصادر', feeders: 'المغذيات وأرقامها ومحطاتها وأحمالها', rows: 'سجل اليوم', date: 'التاريخ', links: 'روابط المحولات والخطوط', ntf: 'التبليغات', maint: 'الصيانة', archive: 'الأرشيف', loads: 'الأحمال', users: 'الحسابات' };
const diff = (a, b) => Object.keys(LAB).filter(k => a[k] !== b[k]);
const ids = x => x.p.evaluate(() => ({ err: typeof IDERR === 'undefined' ? 'none' : IDERR, on: typeof REG !== 'undefined' && !!REG && !REG.x && S.idk === REG.k, n: typeof REG !== 'undefined' && REG ? Object.keys(REG.e).length : 0 }));
const okDiff = (g, a, b) => { const d = diff(a, b); return ok(g, 'لم يتغير شيء من البيانات', !d.length && b.hours >= a.hours, d.map(k => LAB[k]).join('، ') || `${b.count.stations} محطة، ${b.count.feeders} مغذٍّ، ${b.count.days} يوم مؤرشف، ${b.count.users} حسابات`); };
// تأكيد معاينة الشبكة في الإصدار الجديد. يعيد نص النافذة إن رُفضت العملية
const yes = async z => { const r = await until(() => z.evaluate(() => { const b = document.getElementById('askb'); if (!b) return 0; const y = b.querySelector('[data-ab=yes]'); if (!y) { const t = b.innerText.slice(0, 200); b.querySelector('[data-ab=no]').click(); return t; } const n = b.querySelector('[data-nok]'); if (n) n.checked = true; y.click(); return 'ok'; }), 6000); await sleep(400); return r; };
// ما يطفئه كل خط عند قطعه والكل عامل. يجري في الذاكرة ثم تعود الحالة كما كانت، ولا يُحفظ شيء
const cuts = x => x.p.evaluate(() => {
  const base = JSON.stringify(S), k = {}, o = {}, st = (n, f) => { k[n] = window[n]; window[n] = f; }, c0 = window.confirm; st('save', () => { }); st('toast', () => { }); window.confirm = () => true;
  try {
    const n = JSON.parse(base), L = n.l132.map((z, i) => ['L' + i, '132 ' + [z.name, z.no].join(' ')]).concat(n.l33.map((z, i) => ['T' + i, '33 ' + [z.name, z.no].join(' ')]));
    L.forEach(([v, nm]) => { S = JSON.parse(base); S.date = todayS(); S.closure = ''; S.maint = []; S.lines.forEach(l => { delete l.cut; }); S.altF = []; S.l33.forEach(z => { z.log = 1; }); S.rows = S.rows.map(r => { const q = r.map(() => ''); q[0] = '00:00'; return q; }); buildTable(); refresh(); buildLineSel(); const e = document.querySelector('#i-ln'); e.value = v; if (e.value !== v) { o[v + ' ' + nm] = 'لا يظهر'; return; } cutSel('10:00', v); aggregate(); o[v + ' ' + nm] = S.feeders.filter((f, i) => !A.st[i].working).map(f => f.uid).join(); });
  } finally { S = JSON.parse(base); Object.keys(k).forEach(n => { window[n] = k[n]; }); window.confirm = c0; buildTable(); refresh(); }
  return o;
});
const swap = a => { const t = WIN ? path.join(TEST, 'resources', 'app.asar') : path.join(ROOT, 'cur.asar'); fs.copyFileSync(a, t); return t; };

async function pre() {
  fs.rmSync(TD, { recursive: true, force: true });
  const B = path.join(ROOT, 'backup', new Date().toLocaleString('sv-SE').replace(/[ :]/g, '-')), OLDA = path.join(B, 'app.asar');
  R.info = { os: os.version() + ' ' + os.release(), backup: B, asarBefore: sha(ASAR) };
  const G0 = 'النسخة الاحتياطية', h0 = hashes(REAL); copy(REAL, path.join(B, 'data'), Object.keys(h0)); fs.copyFileSync(ASAR, OLDA);
  if (!ok(G0, 'نُسخت كل البيانات والبرنامج وطابقت الأصل', !same(h0, hashes(path.join(B, 'data'))).length && sha(OLDA) === R.info.asarBefore, Object.keys(h0).length + ' ملفاً')) return 1;
  fs.writeFileSync(LAST, JSON.stringify({ B }));
  // نسخة الفحص: التخزين المحلي فقط، بلا مجلد النسخ ولا حساب Google Drive
  const mk = n => { const d = path.join(TD, n), t = path.join(d, 'FeederControl'); copy(path.join(B, 'data'), t, Object.keys(h0).filter(f => f.startsWith('Local Storage' + path.sep) || f === 'migrated.json')); return d; };
  const G1 = 'فحص معزول على نسخة من بياناتك', d = mk('real'); let x = await launch(TEST, swap(OLDA), d);
  ok(G1, 'الفحص يعمل داخل مجلده فقط', path.resolve(x.ud).startsWith(path.resolve(ROOT) + path.sep), x.ud);
  R.info.before = x.ver; const s0 = await snap(x), had = (await ids(x)).on; await x.close();
  R.snap = s0; save();
  x = await launch(TEST, swap(NEWA), d); ok(G1, 'الإصدار الجديد يفتح على ويندوز', x.ver === '1.7.1', x.ver);
  let i = await ids(x); ok(G1, 'اكتمل تجهيز المعرفات', i.err === '' && i.on, JSON.stringify(i)); okDiff(G1, s0, await snap(x));
  const bd = path.join(d, 'FeederControl', 'ids-backup'), bf = fs.existsSync(bd) ? fs.readdirSync(bd) : []; ok(G1, had ? 'المعرفات الموجودة بقيت ولم يُعَد تجهيزها' : 'كُتبت نسخة قبل التجهيز', bf.length === (had ? 0 : 1), bf.join()); await x.close();
  x = await launch(TEST, swap(NEWA), d); const s2 = await snap(x); i = await ids(x); ok(G1, 'بعد الإغلاق والفتح: البيانات والمعرفات ثابتة', !diff(s0, s2).length && i.on && (fs.existsSync(bd) ? fs.readdirSync(bd).length : 0) === bf.length); await x.close();
  x = await launch(TEST, swap(OLDA), d); const s3 = await snap(x); ok(G1, 'الرجوع إلى ' + x.ver + ' يفتح البيانات نفسها', !diff(s0, s3).length, diff(s0, s3).map(k => LAB[k]).join()); await x.close();
  // فتح بطيء كما في أول تشغيل: لا تظهر الشاشة الرئيسية قبل شاشة الدخول
  x = await launch(TEST, swap(NEWA), d); await x.p.addInitScript(() => { window.__f = []; const t = () => { const b = document.querySelector('#bar'), l = document.querySelector('#login'), v = getComputedStyle(document.documentElement, '::before'), cover = v.position === 'fixed' && v.content !== 'none', lg = l && getComputedStyle(l).display === 'flex'; __f.push(cover ? 'cover' : lg ? 'login' : b && b.getBoundingClientRect().height > 5 ? 'main' : 'blank'); if (__f.length < 600 && !(l && l.querySelector('input'))) requestAnimationFrame(t); }; requestAnimationFrame(t); });
  const cd = await x.p.context().newCDPSession(x.p); await cd.send('Emulation.setCPUThrottlingRate', { rate: 12 }); await x.p.reload(); await x.p.waitForSelector('#login input', { timeout: 60000 }); const fl = await x.p.evaluate(() => [...new Set(__f)].join()); await cd.send('Emulation.setCPUThrottlingRate', { rate: 1 }); ok(G1, 'شاشة الدخول تظهر أولاً عند الفتح', !fl.includes('main') && fl.includes('cover'), fl); await x.close();
  // نسخة ثانية: حساب تجربة يُنشأ بالإصدار السابق، ثم يدخل بالإصدار الجديد بكلمة مروره نفسها
  const G3 = 'الدخول وحماية الحسابات', e = mk('edit'), ef = n => path.join(e, 'FeederControl', n), hash = z => z.p.evaluate(() => JSON.parse(localStorage['feederApp.users.v1']).find(u => u.u === 'adm').hash);
  x = await launch(TEST, swap(OLDA), e); await x.p.evaluate(() => { localStorage.removeItem('feederApp.users.v1'); localStorage.removeItem('feederApp.recov.v1'); localStorage['feederApp.first'] = '1'; }); fs.rmSync(ef('accounts-safe.json'), { force: true }); /* في مجلد الفحص وحده */ await x.p.reload(); await x.p.waitForSelector('#l-name');
  for (const [k, v] of [['name', 'مدير تجربة'], ['user', 'adm'], ['pw', 'Test1234'], ['pw2', 'Test1234']]) await x.p.fill('#l-' + k, v); await x.p.click('#l-go'); await until(() => x.p.evaluate('!!CU')); await sleep(2500); await x.p.evaluate(() => { document.querySelector('#modal').style.display = 'none'; }); const h1 = await hash(x), c1 = await cuts(x); await x.close();
  const enter = async (z, pw) => { await z.p.fill('#l-user', 'adm'); await z.p.fill('#l-pw', pw); const t = Date.now(); await z.p.click('#l-go'); const r = await until(() => z.p.evaluate('!!CU'), pw === 'Test1234' ? 20000 : 3000); return r ? Date.now() - t : 0; };
  x = await launch(TEST, swap(NEWA), e); const p = x.p, bad = await enter(x, 'xxxx'), t1 = await enter(x, 'Test1234'); await sleep(2500);
  ok(G3, 'كلمة مرور خاطئة مرفوضة، والصحيحة نفسها تدخل', !bad && t1 > 0, bad + ' / ' + t1); R.info.loginMs = t1;
  const rc = await p.evaluate(() => { const c = document.querySelector('#rc-ok'); if (!c) return 0; c.click(); document.querySelector('#rc-save').click(); return !!localStorage['feederApp.recov.v1']; }); ok(G3, 'يظهر رمز استرداد المدير ويُحفظ تأكيده', rc, rc); await p.evaluate(() => { document.querySelector('#modal').style.display = 'none'; });
  const h2 = await hash(x), sf = fs.existsSync(ef('accounts-old.dat')) ? fs.readFileSync(ef('accounts-old.dat'), 'latin1') : '', raw = sf ? Buffer.from(JSON.parse(sf).d, 'base64').toString('latin1') : '';
  if (/^scrypt\$/.test(h1)) ok(G3, 'كلمة المرور بقيت على تشفيرها نفسه', h2 === h1, h2.slice(0, 13));
  else ok(G3, 'انتقلت كلمة المرور إلى التشفير الجديد، والقديمة محفوظة بحماية ويندوز', /^[0-9a-f]{64}$/.test(h1) && /^scrypt\$/.test(h2) && sf && (!WIN || !raw.includes(h1)), [h1.length, h2.slice(0, 13), sf.length].join());
  const c2 = await cuts(x), cd2 = Object.keys(c1).filter(k => c1[k] !== c2[k]);
  ok('القطع والإعادة', 'كل خط يطفئ المغذيات نفسها كما في ' + R.info.before, Object.keys(c1).length > 0 && Object.keys(c1).length === Object.keys(c2).length && !cd2.length, Object.keys(c1).length + ' خطاً ' + cd2.slice(0, 5).join('، ')); R.info.lines = Object.keys(c1).length;
  ok('القطع والإعادة', 'منطق القطع الجديد مطفأ', await p.evaluate(() => !S.cutN && !xpOn()));
  // تعديل من الشاشة على النسخة الثانية
  const G2 = 'التعديل والواجهة على النسخة المعزولة';
  const hr = await p.evaluate(() => { const X = JSON.parse(JSON.stringify(S)); delete X.hist; X.date = '2026-11-05'; X.closure = '24:00'; X.rows = X.rows.map(r => { r = r.map(() => ''); r[0] = '01:00'; r[1] = '05:00'; return r; }); const A = getArc(); A.push({ t: X.date, date: X.date, day: '', data: X }); arcSave(A); return monthMatrix(2026, 11).hrs.filter(h => h[5] != null).length; });
  await p.evaluate(`showPage('net')`); const f = await until(async () => { for (const z of p.frames().slice(1)) if (await z.evaluate(() => typeof CU !== 'undefined' && !!CU && !!document.querySelector('#p-net') && document.querySelector('#p-net').innerHTML.length > 500).catch(() => 0)) return z; });
  const L = await f.evaluate(() => ({ id: S.stations[4].id, u: S.feeders[5].uid })), el = async (sec, sel, v) => { await f.evaluate(s => { netSec = s; renderNet(); }, sec); await f.fill(sel, v); await f.press(sel, 'Tab'); await yes(f); await sleep(900); };
  await el('s33', '[data-nk=s33][data-nf=name][data-ni="4"]', 'محطة تجربة'); await el('fd', `[data-nk=fd][data-nf=n][data-nu="${L.u}"]`, 'مغذٍ تجربة');
  const nameNow = () => p.evaluate(L => ({ n: S.stations[4].name, id: S.stations[4].id === L.id, f: S.feeders.find(z => z.uid === L.u).n, h: monthMatrix(2026, 11).hrs.filter(h => h[5] != null).length }), L);
  const c = await until(async () => { const q = await nameNow(); return q.n === 'محطة تجربة' && q.f === 'مغذٍ تجربة' ? q : 0; }) || await nameNow();
  ok(G2, 'تغيير اسم محطة ومغذٍ من الشاشة لا يفقد أيامهما', c.n === 'محطة تجربة' && c.id && c.f === 'مغذٍ تجربة' && hr > 0 && c.h === hr, JSON.stringify([c, hr]));
  // نقل مغذٍ إلى محطة أخرى: اليوم السابق يبقى على محطته، والتراجع يعيد كل شيء
  const G4 = 'الشبكة الديناميكية والتقارير', arc0 = await p.evaluate(() => localStorage['feederApp.archive.v1']);
  await p.evaluate(() => { if (S.lines.some(l => l.cut) || altAll(S).length) { S.lines.forEach(l => { delete l.cut; }); S.altF = []; window.save(); flushSave(); } }); await sleep(600);
  const net = () => p.evaluate(() => JSON.stringify([S.stations, S.feeders, S.lines, S.l33, S.l132])), way = u => p.evaluate(u => { const f = S.feeders.find(z => z.uid === u), X = dayX(getArc().find(a => a.date === '2026-11-05').data), g = X.feeders.find(z => z.uid === u); return [S.stations[f.s].name, X.stations[g.s].name, nwDay(X).length === X.feeders.length]; }, u);
  const n0 = await net(), w9 = await way(L.u); let mv = '', to = -1;
  for (const j of await p.evaluate(u => { const s = S.feeders.find(z => z.uid === u).s; return S.stations.map((x, i) => i).filter(i => i !== s && (S.stations[i].trs || []).length).slice(0, 6); }, L.u)) { await p.evaluate(([u, j]) => { mvFeeders([u], j, 0); }, [L.u, j]); mv = await yes(p); if (mv === 'ok') { to = j; break; } }
  const w8 = await way(L.u); await p.evaluate(() => { netUndoLast(); }); const un = await yes(p); await sleep(900); const w7 = await way(L.u), n1 = await net(), arc1 = await p.evaluate(() => localStorage['feederApp.archive.v1']);
  ok(G4, 'نقل مغذٍ: اليوم الحالي على المحطة الجديدة واليوم السابق على القديمة', mv === 'ok' && w8[0] !== w9[0] && w8[1] === w9[1] && w8[2], JSON.stringify([mv, to, w9, w8]));
  ok(G4, 'التراجع يعيد الشبكة كما كانت، والأرشيف لم يُكتب فيه', un === 'ok' && n1 === n0 && w7[0] === w9[0] && arc0 === arc1, JSON.stringify([un, n1 === n0, w7]));
  // خط 132KV جديد من نافذة الإضافة: يُحفظ ويظهر سطره على الشاشة، والتراجع يزيله
  await p.evaluate(() => showPage('net')); await sleep(400); await f.evaluate(() => { netSec = 'l132'; renderNet(); }); await f.click('[data-na=add][data-nk=l132]'); await f.fill('#ad-n', 'خط فحص التثبيت'); await f.selectOption('#ad-f', { index: 1 }); await f.click('#askb [data-ab=yes]'); await until(() => f.evaluate(() => !document.querySelector('#ad-n') && !!document.querySelector('#askb'))); const ad = await yes(f);
  const rw = await until(() => f.evaluate(() => { const r = document.querySelector('#net-body tr.adn'), b = r && r.getBoundingClientRect(); return !!r && b.top >= 0 && b.bottom <= innerHeight + 1 && S.l132.some(z => z.name === 'خط فحص التثبيت' && z.id); })), ls = await until(() => p.evaluate(() => S.l132.some(z => z.name === 'خط فحص التثبيت'))); await f.evaluate(() => { netUndoLast(); }); const ua = await yes(f); const nb = await until(async () => await net() === n0);
  ok(G4, 'إضافة خط 132KV من النافذة تُحفظ ويظهر سطره، والتراجع يزيله', ad === 'ok' && rw && ls && ua === 'ok' && nb, JSON.stringify([ad, rw, ls, ua, nb]));
  const pg = await p.evaluate(() => { const o = []; for (const k of ['rep', 'sma', 'net', 'hrs', 'lod', 'mnt']) { try { RENDER[k](); const e = document.querySelector('#p-' + k); if (!e || e.innerHTML.length < 200) o.push(k); } catch (z) { o.push(k + ' ' + z.message); } } return o; }); ok(G4, 'صفحات التقارير والاقتراحات والشبكة والساعات والأحمال تُرسم', !pg.length, pg.join('، '));
  // تبويب الحسابات والمحادثات: للمدير يفتحان، والمشغّل لا يصل إلى الحسابات. لا اتصال بالإنترنت هنا
  // التبويب يبقى مغطى (boot) حتى يكتمل، ونصه لا يُقرأ قبل زوال الغطاء، لذلك ننتظره
  const G5 = 'الحسابات والمحادثات', fr = async k => { await p.evaluate(k => showPage(k), k); return until(async () => { for (const z of p.frames().slice(1)) if (new RegExp('t=' + k + '($|&)').test(z.url()) && await z.evaluate(k => typeof CU !== 'undefined' && !!CU && curPage === k && !document.documentElement.classList.contains('boot') && document.querySelector('#p-' + k).innerText.length > 20, k).catch(() => 0)) return z; }); };
  const au = await fr('usr'), ar = () => au.evaluate(() => { const n = document.querySelectorAll('[data-ac=tab]').length, t = document.querySelector('#p-usr').innerText; return [n, t.includes('السيطرة والبرنامج'), t.includes('مدير تجربة')]; }), a1 = au ? await until(async () => { const q = await ar(); return q[0] === 3 && q[1] && q[2] ? q : 0; }) || await ar() : [];
  let a2 = []; if (au) for (const k of ['on', 'st']) { await au.click('[data-ac=tab][data-k=' + k + ']'); a2.push(!!await until(() => au.evaluate(k => document.querySelector('[data-ac=tab][data-k=' + k + ']').getAttribute('aria-pressed') === 'true' && document.querySelector('#p-usr').innerText.length > 80, k))); }
  ok(G5, 'تبويب الحسابات يفتح للمدير بأقسامه الثلاثة', a1[0] === 3 && a1[1] && a1[2] && a2.length === 2 && a2.every(Boolean), JSON.stringify([a1, a2]));
  const ch = await fr('cht'), c5 = ch ? await ch.evaluate(() => document.querySelector('#p-cht').innerText.length) : 0; ok(G5, 'صفحة المحادثات تفتح', c5 > 20, c5);
  const gt = await p.evaluate(() => { const k = CU, r = []; try { CU = { u: 'x', name: 'x', perms: permsFor('operator') }; r.push(pageOk('usr'), pageOk('cht'), pageOk('log')); } finally { CU = k; } return r; }); ok(G5, 'تبويب الحسابات للمدير فقط', gt[0] === false && gt[1] === true && gt[2] === true, gt.join());
  // مشاركة البيانات بين الحاسبتين: الدمج يُجرَّب في الذاكرة على نسخة من بياناتك، والنسخة الاحتياطية تُكتب في مجلد الفحص. لا اتصال هنا
  const G6 = 'مشاركة البيانات بين الحاسبتين';
  const sy = await p.evaluate(() => {
    const X = JSON.parse(localStorage['feederApp.v1']), cp = z => JSON.parse(JSON.stringify(z)), raw = localStorage['feederApp.v1'], B = syFlat(X), back = syFlat(syUnflat(new Map(B), X)), nv = c => c === '00:01' ? '00:02' : '00:01'; let same = back.size === B.size; B.forEach((v, k) => { if (back.get(k) !== v) same = false; });
    const a = cp(X), b = cp(X), va = nv(X.rows[0][2]), vb = nv(X.rows[1][2]); a.rows[0][2] = va; b.rows[1][2] = vb; b.stations[2].name += ' ٢'; const L = syFlat(a), Q = syFlat(b), D = new Map(); Q.forEach((v, k) => { if (!syEq(B.get(k), v)) D.set(k, v); });
    const { P, C } = syMerge(B, L, D, () => 1, () => 0), N = new Map(L); P.forEach((v, k) => { if (v == null) N.delete(k); else N.set(k, v); }); const Y = syUnflat(N, a);
    return { n: B.size, same, both: Y.rows[0][2] === va && Y.rows[1][2] === vb && Y.stations[2].name === X.stations[2].name + ' ٢' && Y.feeders.length === X.feeders.length, clash: C.length, kept: localStorage['feederApp.v1'] === raw };
  });
  ok(G6, 'بياناتك تُقسَّم للمشاركة وتُجمع كما كانت', sy.same && sy.n > 0, JSON.stringify(sy)); ok(G6, 'تعديلان من حاسبتين يندمجان معاً', sy.both && sy.clash === 0 && sy.kept, JSON.stringify(sy)); R.info.items = sy.n;
  const tx = 'فحص ' + Date.now(), bk = await p.evaluate(t => window.nativeFS && nativeFS.syncBak ? nativeFS.syncBak(t) : 0, tx); ok(G6, 'النسخة الاحتياطية قبل أول مشاركة تُكتب وتُقرأ', bk && bk.ok && path.resolve(bk.file).startsWith(path.resolve(e) + path.sep) && fs.readFileSync(bk.file, 'utf8') === tx, JSON.stringify(bk));
  await p.evaluate(`tabGo('home')`); const lp = () => p.evaluate(() => { const l = document.querySelector('#cn-lamp'); return l ? [l.className, getComputedStyle(l).display !== 'none', l.innerText.trim().slice(0, 80)] : 0; }), l1 = await until(async () => { const q = await lp(); return q && q[1] && q[2] && !/ g( |$)/.test(q[0]) ? q : 0; }, 25000);
  ok(G6, 'علامة الربط تظهر في الصفحة الرئيسية، ولا تكون خضراء بلا إنترنت', !!l1, JSON.stringify(l1 || await lp()));
  // حسابات الدخول بين الحاسبتين: الدمج يُجرَّب في الذاكرة على حساب التجربة، ولا يُكتب شيء ولا يُرسل
  const G7 = 'حسابات الدخول بين الحاسبتين', us = await p.evaluate(() => {
    const raw = localStorage['feederApp.users.v1'], t = usT(USERS.find(z => z.u === 'adm')), z = () => JSON.parse(t), l = z(), r = z(), q = z(); setPw(l, 'Here1234'); r.name = 'اسم من الحاسبة الثانية'; setPw(q, 'There1234'); const a = usMix(z(), l, r), b = usMix(z(), l, q);
    return { parts: a.name === r.name && pwOk(a, 'Here1234') && !pwOk(a, 'Test1234'), both: pwOk(b, 'Here1234') && pwOk(b, 'There1234') && !pwOk(b, 'Wrong1234'), safe: !/Test1234|Here1234|There1234|"cl"/.test(t + JSON.stringify(b)) && /"hash":"scrypt\$/.test(t), kept: localStorage['feederApp.users.v1'] === raw };
  });
  ok(G7, 'تعديل الحساب نفسه من حاسبتين يندمج، ولا يُقفل على صاحبه', us.parts && us.both && us.kept, JSON.stringify(us)); ok(G7, 'كلمة المرور نفسها لا تدخل في ما يُرسل', us.safe, JSON.stringify(us));
  // تراجع السجل بعد حذف مغذٍ من الشبكة، والحفظ من تبويبين معاً
  await p.evaluate(() => showPage('log')); const lf = await until(async () => { for (const z of p.frames().slice(1)) if (/win=log/.test(z.url()) && await z.evaluate(() => typeof CU !== 'undefined' && !!CU && document.querySelectorAll('#lt tbody tr').length > 5).catch(() => 0)) return z; });
  const rowsOf = () => p.evaluate(() => { const s = JSON.parse(localStorage['feederApp.v1']), o = {}; s.feeders.forEach((f, i) => { o[f.uid] = s.rows[i].join(); }); return o; });
  const pick = await lf.evaluate(() => { aggregate(); const i = S.feeders.findIndex((f, n) => n > 20 && !(A.mnt && A.mnt.has(f.uid))); return { i, u: S.feeders[i].uid, del: S.feeders[2].uid }; }), w0 = await rowsOf();
  await lf.evaluate(i => setCells([[i, 19, S.rows[i][19] === '23:41' ? '23:42' : '23:41']], 'تجربة'), pick.i); const T0 = Date.now(), wait = g => until(async () => { const w = await rowsOf(); return g(w) ? w : 0; });
  const w1 = await wait(w => same(w0, w).length) || await rowsOf(); R.info.saveMs = Date.now() - T0; await sleep(600);
  await f.evaluate(u => netDelFd(S.feeders.find(z => z.uid === u)), pick.del); await yes(f); await wait(w => !(pick.del in w)); await sleep(600); await p.evaluate(`tabGo('log')`); await until(() => lf.evaluate(u => !S.feeders.some(z => z.uid === u), pick.del)); await sleep(600);
  await lf.click('#b-undo'); await wait(w => w[pick.u] === w0[pick.u]); await sleep(2000);
  const w2 = await rowsOf(), gone = Object.keys(w0).filter(k => !(k in w2)); ok(G2, 'التراجع في السجل بعد حذف مغذٍ لا يغيّر مغذياً آخر', same(w0, w1).length === 1 && gone.length === 1 && String(gone[0]) === String(pick.del) && !Object.keys(w2).some(k => w2[k] !== w0[k]), JSON.stringify({ edited: same(w0, w1).length, gone, del: pick.del, i: pick.i, u: pick.u, others: Object.keys(w2).filter(k => w2[k] !== w0[k]).slice(0, 5).map(k => [k, w0[k], w2[k]]) }));
  await lf.evaluate(u => setCells([[S.feeders.findIndex(z => z.uid === u), 19, '23:43']], 'تجربة'), pick.u); await sleep(60); await p.evaluate(() => { S.ftChk = 'تجربة'; window.save(); });
  const pair = () => p.evaluate(u => { const s = JSON.parse(localStorage['feederApp.v1']); return [s.rows[s.feeders.findIndex(z => z.uid === u)][19], s.ftChk]; }, pick.u); await until(async () => { const q = await pair(); return q[0] === '23:43' && q[1] === 'تجربة'; }); await sleep(2000); const two = await pair(); ok(G2, 'تعديلان من تبويبين في اللحظة نفسها يبقيان معاً', two[0] === '23:43' && two[1] === 'تجربة', two.join());
  R.info.tabMs = await p.evaluate(async () => { const t = performance.now(); showPage('mnt'); const y = TABS[TABS.length - 1]; while (performance.now() - t < 15000) { try { const d = y.f.contentDocument; if (d.querySelector('.page.act') && !d.documentElement.classList.contains('boot')) break; } catch (z) { } await new Promise(r => setTimeout(r, 10)); } return Math.round(performance.now() - t); });
  await p.evaluate(`tabGo('home')`); await sleep(700); await p.click('#b-menu'); await sleep(500);
  const m = await p.evaluate(() => { const b = document.querySelector('#b-menu').getBoundingClientRect(), m = document.querySelector('#menu').getBoundingClientRect(), B = document.body; return { gap: Math.round(m.top - b.bottom), outer: B.scrollHeight - B.clientHeight }; }); ok(G2, 'القائمة تفتح تحت زرها وشريط تمرير واحد', m.gap >= 0 && m.gap <= 8 && m.outer <= 1, JSON.stringify(m));
  await p.evaluate(() => idleLock()); await sleep(900); const lk = await p.evaluate(() => [!!CU, getComputedStyle(document.querySelector('#login')).display]); ok(G3, 'القفل التلقائي يغلق البرنامج ويعرض شاشة الدخول', lk[1] === 'flex', lk.join()); await x.close();
  x = await launch(TEST, swap(NEWA), e); const t2 = await enter(x, 'Test1234'); await sleep(1500); const nm = await x.p.evaluate(() => S.stations[4].name); ok(G3, 'بعد الإغلاق والفتح: الدخول يعمل والتعديلات محفوظة', t2 > 0 && nm === 'محطة تجربة', t2 + ' ' + nm); R.info.loginMs2 = t2; await x.close();
  // حاسبة جديدة بلا حسابات: زر أخذ الحسابات من الحاسبة الأخرى. على نسخة الفحص وحدها
  x = await launch(TEST, swap(NEWA), e); await x.p.evaluate(() => { localStorage.removeItem('feederApp.users.v1'); localStorage.removeItem('feederApp.recov.v1'); localStorage['feederApp.first'] = '1'; }); fs.rmSync(ef('accounts-safe.json'), { force: true }); await x.p.reload(); await x.p.waitForSelector('#l-name');
  const jn = [await x.p.isVisible('#l-join')]; if (jn[0]) { await x.p.click('#l-join'); jn.push(!!await until(() => x.p.isVisible('#j-em'), 5000)); await x.p.click('#r-back'); jn.push(!!await until(() => x.p.isVisible('#l-name'), 5000)); } ok(G7, 'حاسبة جديدة تعرض زر أخذ الحسابات من الحاسبة الأخرى', jn.length === 3 && jn.every(Boolean), jn.join()); await x.close();
  ok(G2, 'لا أخطاء برمجية في الصفحات', !errs.length, [...new Set(errs)].join(' | '));
  ok('البرنامج الأساسي', 'لم تتغير بياناته أثناء الفحص', !same(h0, hashes(REAL)).length && sha(ASAR) === R.info.asarBefore, same(h0, hashes(REAL)).join());
  return R.tests.every(t => t.ok) ? 0 : 1;
}
async function post() {
  const G = 'البرنامج بعد التثبيت', n = R.tests.length; ok(G, 'ملف البرنامج هو 1.7.1 المفحوص', sha(ASAR) === sha(NEWA));
  let x = await launch(BASE, ASAR, null); ok(G, 'يفتح بالإصدار 1.7.1 وعلى بياناتك', x.ver === '1.7.1' && path.resolve(x.ud) === path.resolve(REAL), x.ver + ' ' + x.ud);
  let i = await ids(x); ok(G, 'اكتمل تجهيز المعرفات', i.err === '' && i.on, JSON.stringify(i)); okDiff(G, R.snap, await snap(x)); await x.close();
  x = await launch(BASE, ASAR, null); i = await ids(x); const d = diff(R.snap, await snap(x)); ok(G, 'بعد الإغلاق والفتح ثانية: كل شيء محفوظ', i.on && !d.length, d.map(k => LAB[k]).join()); await x.close();
  ok(G, 'لا أخطاء برمجية', !errs.length, [...new Set(errs)].join(' | '));
  return R.tests.slice(n).every(t => t.ok) ? 0 : 1;
}
function undo() {
  const { B } = JSON.parse(fs.readFileSync(LAST, 'utf8')), D = path.join(B, 'data'), h = hashes(D);
  fs.copyFileSync(path.join(B, 'app.asar'), ASAR);
  fs.renameSync(REAL, path.join(ROOT, 'data-after-' + Date.now())); copy(D, REAL, Object.keys(h));
  return ok('الإرجاع', 'عاد البرنامج والبيانات كما كانا قبل التثبيت', !same(h, hashes(REAL)).length && sha(ASAR) === R.info.asarBefore) ? 0 : 1;
}
function text(code) {
  const f = R.tests.filter(t => !t.ok), L = ['تثبيت 1.7.1 والفحص التلقائي', '===========================', 'نجح ' + (R.tests.length - f.length) + ' من ' + R.tests.length]; let g = '';
  for (const t of R.tests) { if (t.g !== g) { g = t.g; L.push('', '[' + g + ']'); } L.push((t.ok ? '✓ ' : '✗ ') + t.n + (t.ok ? '' : '  <<  ' + t.x)); }
  fs.writeFileSync(path.join(ROOT, 'result.txt'), '\ufeff' + L.join('\r\n')); R[MODE + 'Code'] = code; R[MODE + 'Ended'] = new Date().toISOString(); if (MODE === 'undo' || (MODE === 'pre') === !!code) delete R.snap; save();
}
(async () => { let c; try { c = await ({ pre, post, undo })[MODE](); } catch (e) { ok('عام', 'اكتمال المرحلة ' + MODE, false, e && e.stack || e); c = 1; } try { text(c); } catch (e) { } process.exit(c); })();
