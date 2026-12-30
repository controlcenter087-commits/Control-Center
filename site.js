/* الموقع: الحصة المجهزة والأحمال التي لا تصل من RTU، للقراءة فقط.
   المستخدم يدخل بنفسه في نافذة الموقع (فيها رمز صورة). بعدها تبقى النافذة مخفية على صفحة العرض، ويُقرأ نصها كما يظهر، بلا طلبات إضافية: الصفحة تجدد نفسها.
   لا يُحفظ اسم ولا كلمة مرور. ويُمنع من هذه النافذة كل ما يعدّل بيانات الموقع. */
const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('path'), fs = require('fs'), http = require('http'), { spawn } = require('child_process');
const PART = 'persist:site-read', TEST = process.env.FEEDER_LIVE_TEST === '1', T = (a, b) => TEST ? b : a;
const EVERY = T(5000, 300), STALE = T(300000, 4000), RETRY = T(60000, 1500), LATE = 900000, HOME = '/DashboardAnbarCenter/Index', TAB = 'Real RTU', TAB2 = 'Dashboard';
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
  const hz = freq(L); if (hz != null) g.hz = hz; return { cards: cards.filter(x => x.rows.length), g };
}
/* التردد في تبويب «Dashboard»: رقم بين 45 و55 قرب «Frequency Anbar Center»، قبله أو بعده. ما معه Hz أولاً، ثم الأدق منزلةً، ثم الأقرب */
function freq(L) {
  const F = L.map((x, i) => /freq|التردد/i.test(x) ? i : -1).filter(i => i >= 0), i = F.find(j => /anbar|الانبار|الأنبار/i.test(L[j] + ' ' + (L[j + 1] || ''))) ?? F[0]; if (i == null) return null; let b = null;
  for (let j = Math.max(0, i - 4); j <= Math.min(L.length - 1, i + 5); j++) { const m = /^(?:.*(?:freq|التردد)[^\d]*)?(\d\d(?:\.\d+)?) *(hz|هرتز)?$/i.exec(L[j]); if (!m || +m[1] < 45 || +m[1] > 55) continue; const h = m[2] || /^hz$/i.test(L[j + 1] || '') ? 1 : 0, p = Math.min(2, (m[1].split('.')[1] || '').length); if (!h && !p) continue; const s = h * 100 + p * 20 - Math.abs(j - i) - (j < i ? .5 : 0); if (!b || s > b[0]) b = [s, +m[1]]; }
  return b && b[1];
}
/* ما لا يصل من RTU: محطات ليست في جهاز المركز، وسطور في محطة معروفة ليست من محولاتها */
const KNOWN = /^(HEET|RAMADI (EAST|WEST|NEW|NORTH|SOUTH)|JAZERIA|JAZEERA|KUBE)/;
/* الحمل سطر فيه فولتية. أسطر الملخص مثل «Shortach Forced» ليست أحمالاً */
function outside(p) {
  const o = [], now = Math.max(0, ...p.cards.map(c => c.at)), clean = s => s.replace(/[|,]/g, ' ').replace(/\s+/g, ' ').trim();
  p.cards.forEach(c => c.rows.forEach(([n, v]) => { if (!/\d ?KV\b/i.test(n)) return; const t = /^T[A-F]\b/i.test(n); if (KNOWN.test(c.st) && t) return; const old = !!c.at && now - c.at > LATE; o.push({ st: clean(c.st.replace(/\(.*$/, '')), n: clean(n.replace(/\([^)]*MVA\)?.*$/i, '')), v, old, t: c.at }); }));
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
const WALK = `const o=[];let z=0;if(document.body){const w=document.createTreeWalker(document.body,4);while(w.nextNode()){const n=w.currentNode,e=n.parentElement,v=n.data.trim();if(!v||!e||/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(e.tagName)||!e.getClientRects().length)continue;z+=v.length;if(z>200000)break;o.push(v)}}`;
const READ = c => `(()=>{${WALK}const t=o.join('\\n'),r=/KV SIDE|GATE ?WAY/i.test(t);let b=0;if(${c}&&!r&&!/\\/Account\\//i.test(location.pathname)){const e=[...document.querySelectorAll('a,button,li,[role=tab]')].filter(x=>x.textContent.replace(/\\s+/g,' ').trim().toLowerCase()===${JSON.stringify(TAB.toLowerCase())}).pop();if(e){b=1;if(!window.__rt||Date.now()-window.__rt>20000){window.__rt=Date.now();e.click()}}}return{t,p:location.pathname,r,b}})()`;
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
/* ---------- إضافة كروم: قراءة احتياطية ----------
   إضافة صغيرة يثبتها المستخدم في كروم. تقرأ النص الظاهر من صفحة الموقع المفتوحة، ولا تضغط ولا تكتب ولا تقرأ الحساب، وترسله إلى هذا البرنامج داخل الحاسبة نفسها.
   المنفذ على 127.0.0.1 وحده، فلا تصل إليه حاسبة أخرى. ولا يقبل إلا رسالة من الإضافة نفسها، يعرفها من رقمها الثابت الذي يكتبه كروم ولا تستطيع صفحة ويب تزويره. الإضافة نفسها تعمل على أي حاسبة، ولا يرد بأي بيانات. */
const PORT = TEST ? +process.env.FEEDER_SITE_PORT || 47113 : 47113, AGE = T(150000, 3000);
const EKEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAoDep1i3D0BMM9qSI6Ymhxw2HWYS8AJjqe96dqBuFnbIkZl7Z/GNEd78aicpnlovjYu4CrqwSpnMOMwtUf95hYnhSTazPtw+dL1kENZtgzUkIi1k6Z8EllfXu1f2OmMrkpyjMSxj4VyVEwhFDJfbEi8imD4Bo3OqnteBnG1LYq5jGfkXiUIJnsp5ZOPLbzhNW/tSY1pPorqP+EfE8wBJCnLsD7pJSTXoXCQnn+e0febyVqbYmGOn5xzOZIVUFbLCVdekfSbitmF/rU8kxRXK+Nq91X/7LiHcRxA9N1925NNNXejn9uCH29IyOpCseDs7NxnVEJFxmjXjangAKgCSYSQIDAQAB', EID = 'mhjjodmonjdpoopnpdeghfghicbdfopm';
const none = () => ({ at: 0, seen: 0, data: null, e: '', pg: {}, o: [], oat: 0, g: {}, gat: {}, v: '', vat: 0 });
let srv = null, srvErr = '', ch = none();
/* got: وصلت أرقام الموقع إلى هذه الحاسبة نفسها مرة على الأقل. التنبيه عند الانقطاع لها وحدها */
const mark = () => { if (!saved().got) keep(s => { s.got = 1; }); };
/* قد تكون للموقع أكثر من صفحة مفتوحة في كروم: واحدة على «Dashboard» وأخرى على «Real RTU» وثالثة على الدخول. تُجمع أرقامها، ولا تمسح إحداها أرقام الأخرى */
function took(m) {
  const n = Date.now(); ch.seen = n; if (!host() && typeof m.h === 'string' && okHost(m.h)) { keep(s => { s.host = m.h; }); } const idle = n - ch.at > AGE / 5; if (m.login) { if (idle) ch.e = 'login'; return; }
  const p = parse(m.t), o = outside(p), w = o.length ? 1 : 0; if (!w && p.g.q == null) { if (idle) ch.e = 'tab'; note(m.t); return; }
  const k = JSON.stringify([p.cards, p.g]), z = ch.pg[w] || (ch.pg[w] = { k: '', at: 0 }); if (k !== z.k) { z.k = k; z.at = n; } if (n - z.at > STALE) { if (idle) ch.e = 'old'; z.at = n; return 'again'; }
  if (!w) note(m.t, 'website-dashboard'); if (w) { ch.o = o; ch.oat = n; mark(); } const f = n - ch.oat < AGE; Object.keys(p.g).forEach(x => { ch.g[x] = p.g[x]; ch.gat[x] = n; }); const g = {}; Object.keys(ch.g).forEach(x => { if (n - ch.gat[x] < AGE) g[x] = ch.g[x]; });
  ch.at = n; ch.e = f ? '' : 'tab'; ch.data = { g, o: f ? ch.o : [], oat: ch.oat };
}
function serve() {
  if (srv || saved().noext) return; extFresh(); srvErr = '';
  srv = http.createServer((q, r) => {
    const end = c => { r.writeHead(c, { connection: 'close' }); r.end(); };
    if (q.method !== 'POST' || q.url !== '/site' || q.headers.host !== '127.0.0.1:' + PORT || q.headers.origin !== 'chrome-extension://' + EID) { q.resume(); end(403); return; }
    const b = []; let z = 0; q.on('data', d => { z += d.length; if (z > 1e6) q.destroy(); else b.push(d); }); q.on('end', () => { try { const m = JSON.parse(Buffer.concat(b).toString('utf8')), v = String(q.headers['x-ver'] || '').slice(0, 12); ch.v = v || (Date.now() - ch.vat > 60000 ? '' : ch.v); if (v) ch.vat = Date.now(); const again = m && (m.login === true || typeof m.t === 'string') ? took(m) === 'again' : false; r.writeHead(200, { connection: 'close', 'content-type': 'application/json' }); r.end(JSON.stringify({ again })); } catch (e) { end(400); } });
  });
  srv.on('error', e => { srvErr = e.code === 'EADDRINUSE' ? 'port' : 'srv'; srv = null; }); srv.requestTimeout = 5000; srv.maxConnections = 8; srv.listen(PORT, '127.0.0.1');
}
const unserve = () => { if (srv) srv.close(); srv = null; ch = none(); };
const extDir = () => path.join(app.getPath('documents'), 'EOC-Chrome');
/* ملفات الإضافة تُكتب على هذه الحاسبة بعنوان الموقع، فلا يدخل في كود البرنامج */
const EXTV = '1.3';
function extWrite() {
  const h = host(); if (!h) return false; const d = extDir(), at = (TEST ? 'http://' + h.split(':')[0] : 'https://' + h) + '/*', put = (n, t) => fs.writeFileSync(path.join(d, n), t);
  fs.mkdirSync(d, { recursive: true });
  put('read.js', `/* يقرأ النص الظاهر. وفي صفحتي القراءة المثبتتين وحدهما يفتح تبويب العرض: «${TAB}» في الأولى و«${TAB2}» في الثانية، ولا يضغط غيرهما */
const read=()=>{if(/^\\/Account\\//i.test(location.pathname))return{login:true};${WALK}return{t:o.join('\\n')}};
let last=0;
const view=(name,ms)=>{if(Date.now()-last<ms)return;const e=[...document.querySelectorAll('a,button,li,[role=tab]')].filter(x=>x.textContent.replace(/\\s+/g,' ').trim().toLowerCase()===name).pop();if(e){last=Date.now();e.click()}};
const send=()=>{const m=read();m.h=location.host;try{chrome.runtime.sendMessage(m).then(a=>{if(!a||!m.t)return;if(a.reader===1&&!/KV SIDE|GATE ?WAY/i.test(m.t))view(${JSON.stringify(TAB.toLowerCase())},${T(20000, 1000)});if(a.reader===2&&!/freq|التردد/i.test(m.t))view(${JSON.stringify(TAB2.toLowerCase())},${T(120000, 1000)})}).catch(()=>{})}catch(e){}};
setInterval(send,${EVERY});send();
chrome.runtime.onMessage.addListener(m=>{if(m==='read')send()});
`);
  put('bg.js', `const AT='${at}',HOME='${base() + HOME}',V=chrome.runtime.getManifest().version,ACC=/^https?:\\/\\/[^/]+\\/Account\\//i;
/* الإرسال إلى البرنامج على هذه الحاسبة وحدها. */
const go=async m=>{try{const r=await fetch('http://127.0.0.1:${PORT}/site',{method:'POST',headers:{'x-ver':V,'content-type':'application/json'},body:JSON.stringify(m)});if(!r.ok)return null;return await r.json()}catch(e){return null}};
/* صفحتا القراءة: تبويبان مثبتان صغيران تفتحهما الإضافة وحدها ما دام البرنامج يعمل، ولا تلمس صفحات المستخدم الأخرى. الأقدم للأحمال، والثاني للتردد */
const pins=a=>a.filter(t=>t.pinned).sort((x,y)=>x.id-y.id);
let busy=null,at=0;
const ensure=()=>busy||(busy=run().catch(()=>{}).finally(()=>{busy=null}));
async function run(){at=Date.now();if(!await go({hi:1}))return;const all=await chrome.tabs.query({url:AT}),P=pins(all).slice(0,2);if(!P.length){await chrome.tabs.create({url:HOME,pinned:true,active:false});return}
if(P.length<2&&P[0].status==='complete'&&!ACC.test(P[0].url||'')){await chrome.tabs.create({url:HOME,pinned:true,active:false});return}
for(const r of P)if(ACC.test(r.url||'')&&all.some(t=>t.id!==r.id&&t.status==='complete'&&!ACC.test(t.url||''))){await chrome.tabs.update(r.id,{url:HOME});return}
for(const t of all)chrome.tabs.sendMessage(t.id,'read').catch(()=>{if(P.some(r=>r.id===t.id)&&t.status==='complete')chrome.tabs.reload(t.id).catch(()=>{})})}
chrome.runtime.onMessage.addListener((m,s,back)=>{if(s.id!==chrome.runtime.id||!s.tab)return;const p=s.tab.pinned;if(p)chrome.tabs.update(s.tab.id,{autoDiscardable:false}).catch(()=>{});else if(Date.now()-at>${T(10000, 700)})ensure();go(m).then(async a=>{if(a&&a.again&&p)chrome.tabs.reload(s.tab.id).catch(()=>{});const i=p?pins(await chrome.tabs.query({url:AT})).findIndex(t=>t.id===s.tab.id):-1;back({reader:i===0?1:i===1?2:0})}).catch(()=>back({reader:0}));return true});
/* كروم يبطئ الصفحات غير الظاهرة، فتوقظها الإضافة كل نصف دقيقة */
chrome.alarms.create('r',{periodInMinutes:.5});chrome.alarms.onAlarm.addListener(ensure);chrome.runtime.onStartup.addListener(ensure);chrome.runtime.onInstalled.addListener(ensure);ensure();
`);
  put('manifest.json', JSON.stringify({ manifest_version: 3, name: 'EOC - قراءة الموقع (للمشاهدة فقط)', version: EXTV, description: 'ترسل الأرقام الظاهرة في صفحة الموقع إلى برنامج تشغيل وتحكم المغذيات على هذه الحاسبة. تفتح تبويبي العرض «' + TAB + '» و«' + TAB2 + '» وحدهما، ولا تكتب ولا تغيّر شيئاً.', key: EKEY, minimum_chrome_version: '110', permissions: ['alarms'], host_permissions: [at, 'http://127.0.0.1/*'], background: { service_worker: 'bg.js' }, content_scripts: [{ matches: [at], js: ['read.js'], run_at: 'document_idle' }] }, null, 1));
  return true;
}
/* تحديث البرنامج يحدّث ملفات الإضافة، ويقرؤها كروم عند فتحه من جديد */
const extHas = () => { try { return JSON.parse(fs.readFileSync(path.join(extDir(), 'manifest.json'), 'utf8')).version || ''; } catch (e) { return ''; } }, extFresh = () => { const v = extHas(); if (v && v !== EXTV) try { extWrite(); } catch (e) { } };
function extMake() {
  const h = host(); if (!h) return { ok: false, e: 'addr' }; keep(s => { s.host = h; delete s.tok; delete s.noext; delete s.auto; });
  try { extWrite(); } catch (e) { return { ok: false, e: 'disk' }; }
  serve(); if (!TEST) shell.openPath(extDir()); return { ok: true, dir: extDir() };
}
/* عنوان الموقع من حاسبة مربوطة على الشبكة المحلية، لحاسبة لا تعرفه: يُكتب به مجلد الإضافة هنا بدل نسخه باليد. الأرقام لا تنتقل، وكل حاسبة تقرأ من كرومها */
function learn(h) {
  if (!disk || saved().noext || typeof h !== 'string' || !okHost(h)) return; if (!host()) keep(s => { s.host = h; });
  if (!extHas()) try { extWrite(); keep(s => { s.auto = 1; }); } catch (e) { }   // auto: المجلد هنا، ولم تُثبَّت الإضافة في كروم بعد
}
let launched = 0;
function launch() {
  const u = base() + HOME, E = process.env, c = [E.PROGRAMFILES, E['PROGRAMFILES(X86)'], E.LOCALAPPDATA].filter(Boolean).map(d => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')).find(f => fs.existsSync(f)); launched++; if (TEST) return '';
  if (c) { const p = spawn(c, [u], { detached: true, stdio: 'ignore' }); p.on('error', () => shell.openExternal(u)); p.unref(); } else shell.openExternal(u); return c;
}
/* الحاسبة التي قرأت الموقع من كروم من قبل: إن لم يصل شيء بعد فتح البرنامج بقليل يُفتح كروم وحده، مرة واحدة في كل تشغيل */
let once = false;
function wake() { if (once || saved().noext || !saved().got || saved().on || !host()) return; once = true; const t = setTimeout(() => { if (!quit && !saved().noext && !ch.seen && pick().via === '') launch(); }, T(45000, 2500)); if (t.unref) t.unref(); }
/* فتح الموقع في كروم المستخدم نفسه: يبقى أمامه للعرض، والإضافة تقرأ منه. إن لم تكن نافذة البرنامج تقرأ تُغلق، فيصير كروم المصدر وحده */
function chrome(h) {
  h = String(h || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || host(); if (!okHost(h)) return { ok: false, e: 'addr' }; if (h !== saved().host) keep(s => { s.host = h; });
  let made = false; if (saved().noext || (!extHas() || saved().auto) && !ch.seen) { const r = extMake(); if (!r.ok) return r; made = true; } serve();
  if (!data || err || Date.now() - at > T(90000, 2500)) { stop(); keep(s => { delete s.on; }); }
  const c = launch();
  return { ok: true, made, found: !!c, dir: extDir(), u: TEST ? base() + HOME : '' };
}
/* الأساس نافذة البرنامج. إن انقطعت دقيقة ونصفاً أخذ من كروم */
function pick() { const n = Date.now(), a = data && !err && n - at < T(90000, 2500), b = ch.data && n - ch.at < AGE; return a ? { via: 'win', data, at } : b && (!data || ch.data.o.length || n - at > AGE) ? { via: 'chrome', data: ch.data, at: ch.at } : { via: '', data, at }; }
/* نص الصفحة كما قُرئ، مرة في الساعة، على هذه الحاسبة وحدها: يُراجع منه ما لم يُفهم */
const noted2 = {};
function note(t, f = 'website') { const k = new Date().toISOString().slice(0, 13) + (data ? 1 : 0); if (f !== 'website') { if (noted2[f] === k) return; noted2[f] = k; } else { if (k === noted) return; noted = k; } try { const d = path.join(app.getPath('userData'), 'live-log'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, f + '.txt'), String(t).slice(0, 30000)); } catch (e) { } }
function open(h, parent) {
  h = String(h || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, ''); if (!okHost(h)) return { ok: false, e: 'addr' };
  if (h !== host()) { stop(); data = null; } keep(s => { s.host = h; s.on = true; });
  if (!win || win.isDestroyed()) { make(parent, true); ask = true; go(); run(); if (!keptOn()) err = 'login'; } else { if (!mine(win.webContents.getURL())) go(); win.show(); win.focus(); if (!on) run(); }
  return { ok: true };
}
/* عند فتح البرنامج: إن بقيت جلسة الموقع مفتوحة تعود القراءة وحدها، وإلا يُطلب الدخول */
function auto(parent) { serve(); wake(); if (on || win || !saved().on || !host()) return false; make(parent, false); go(); run(); return true; }
function stop() { halt(''); const w = win; win = null; data = null; at = 0; sig = ''; if (w && !w.isDestroyed()) w.destroy(); return true; }
/* خلايا بصيغة خلايا الجهاز: المحطة، 33، اسم السطر، WEB */
function rows() {
  const seen = new Set(), { data, at: at0 } = pick(); if (!data) return []; const at = data.oat || at0; return data.o.map(x => ({ k: [x.st, 33, x.n, 'WEB'].join('|'), st: x.st, kv: 33, bay: x.n, n: 'WEB', at, i: null, mw: x.old ? null : x.v, pf: null, raw: x.old ? null : x.v, iv: x.old, odd: false, ph: false })).filter(r => !seen.has(r.k) && seen.add(r.k));
}
/* qat: آخر وصول للحصة، أو وقت فتح البرنامج. بعد lim من الانقطاع تُفتح كتابتها باليد */
const born = Date.now(), CUT = T(600000, 6000);
const state = () => { const p = pick(); return { qat: Math.max(born, data && data.g.q != null ? at : 0, ch.gat.q || 0), lim: CUT, on, err, at: p.at, via: p.via, host: host(), saved: !!saved().on, got: !!saved().got, vis: !!win && !win.isDestroyed() && win.isVisible(), g: p.data ? p.data.g : null, hz: ch.g.hz != null && Date.now() - ch.gat.hz < 6e5 ? [ch.g.hz, ch.gat.hz] : data && data.g.hz != null ? [data.g.hz, at] : null, rows: rows(), ext: !saved().noext && (!!ch.seen || !!saved().got || !!extHas()), extOn: !!srv, extErr: srvErr || ch.e, extAt: ch.at, extSeen: ch.seen, extOld: !!ch.seen && ch.v !== EXTV, dir: extDir() }; };
function register(isMain, getWin, sealed) {
  disk = sealed('site.dat', () => ({ host: '', on: false, in: false }));
  const reg = (ch, bad, fn) => ipcMain.on('site:' + ch, (e, ...a) => { let v = bad; try { if (isMain(e)) v = fn(...a); } catch (x) { } e.returnValue = v; });
  reg('open', { ok: false }, h => open(h, getWin())); reg('auto', false, () => auto(getWin())); reg('state', null, state);
  reg('ext', { ok: false }, extMake); reg('chrome', { ok: false }, chrome); if (TEST) reg('launched', 0, () => launched); reg('extOff', false, () => { unserve(); keep(s => { s.noext = 1; delete s.tok; }); return true; });
  reg('stop', false, () => { keep(s => { s.on = false; }); return stop(); });
  reg('forget', false, () => { stop(); unserve(); disk.set({ host: '', on: false, in: false }); ready(); ready.s.clearStorageData().catch(() => { }); ready.s.clearCache().catch(() => { }); return true; });
}
module.exports = { register, host: () => disk ? host() : '', learn, owns, rows, stop, end: () => { quit = true; stop(); unserve(); }, _parse: parse, _outside: outside };
