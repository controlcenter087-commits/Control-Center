// حماية الحسابات: تشفير بطيء لكلمات المرور (scrypt)، وعدّاد محاولات يبقى بعد إعادة التشغيل، وملفات تُحفظ بحماية ويندوز (DPAPI عبر safeStorage).
const { app, safeStorage, ipcMain } = require('electron');
const crypto = require('crypto'); const fs = require('fs'); const path = require('path');
const file = n => path.join(app.getPath('userData'), n);
function put(name, text) { const f = file(name), tmp = f + '.tmp'; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, f); }

/* ---------- كلمات المرور ---------- */
// الصيغة: scrypt$log2N$r$p$بصمة. الأرقام محفوظة مع البصمة، فيمكن رفعها لاحقاً دون إبطال ما سبق
const LOG = 15, R = 8, P = 3;
const scrypt = (pw, salt, n, r, p) => crypto.scryptSync(String(pw), String(salt), 32, { N: 2 ** n, r, p, maxmem: 256 * 1024 * 1024 });
const make = (pw, salt) => ['scrypt', LOG, R, P, scrypt(pw, salt, LOG, R, P).toString('hex')].join('$');
function check(pw, salt, hash) {
  const m = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([0-9a-f]{64})$/.exec(String(hash || ''));
  let a, b;
  if (m) { const n = +m[1], r = +m[2], p = +m[3]; if (n < 14 || n > 17 || r !== 8 || p < 1 || p > 5) return false; a = scrypt(pw, salt, n, r, p); b = Buffer.from(m[4], 'hex'); }
  else if (/^[0-9a-f]{64}$/.test(String(hash || ''))) { a = crypto.createHash('sha256').update(salt + '|' + pw, 'utf8').digest(); b = Buffer.from(hash, 'hex'); }   // الصيغة السابقة
  else return false;
  return crypto.timingSafeEqual(a, b);
}

/* ---------- عدّاد المحاولات الخاطئة ---------- */
const TRIES = 5, WAIT = 15000, GF = 'login-guard.json';
let guard = null;
function gGet() { if (!guard) { guard = { n: 0, until: 0 }; try { const d = JSON.parse(fs.readFileSync(file(GF), 'utf8')); guard = { n: Math.min(TRIES - 1, Math.max(0, d.n | 0)), until: +d.until || 0 }; } catch (e) { } } return guard; }
function gPut(n, until) { guard = { n, until }; try { put(GF, JSON.stringify(guard)); } catch (e) { } }
const gWait = () => Math.max(0, Math.min(WAIT, gGet().until - Date.now()));   // تغيير ساعة الحاسبة لا يطيل الانتظار
function gFail() { const n = gGet().n + 1; if (n >= TRIES) gPut(0, Date.now() + WAIT); else gPut(n, guard.until); }
function gOk() { const g = gGet(); if (g.n || g.until) gPut(0, 0); }

/* ---------- ملفات محمية بحساب ويندوز ---------- */
const can = () => { try { return safeStorage.isEncryptionAvailable(); } catch (e) { return false; } };
function sealed(name, empty) {
  let v = null;
  const read = () => JSON.parse(safeStorage.decryptString(Buffer.from(JSON.parse(fs.readFileSync(file(name), 'utf8')).d, 'base64')));
  return {
    get() { if (!v) { v = empty(); try { if (can()) v = Object.assign(v, read()); } catch (e) { } } return v; },
    // لا يُكتب شيء مكشوف: بلا حماية متاحة يبقى في الذاكرة إلى إغلاق البرنامج. true تعني أن الملف كُتب ثم قُرئ وطابق
    set(x) { v = x; try { if (!can()) return false; put(name, JSON.stringify({ v: 1, d: safeStorage.encryptString(JSON.stringify(x)).toString('base64') })); return JSON.stringify(read()) === JSON.stringify(x); } catch (e) { return false; } }
  };
}
const key = u => String(u || '').trim().toLowerCase(), has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const link = sealed('link.dat', () => ({ links: {}, cur: '' }));    // رموز الربط بالإنترنت: كل رمز باسم الحساب الذي ربطه، وcur صاحب ربط هذه الحاسبة
const old = sealed('accounts-old.dat', () => ({ users: {} }));      // بصمات ما قبل التشفير الجديد، للرجوع عند الحاجة
const rem = sealed('saved-login.dat', () => ({ u: {}, hold: [] }));   // الحسابات المحفوظة في شاشة الدخول. hold: حسابات تُكتب كلمة مرورها مرة واحدة بعد قفل الخمول
const change = (box, f) => { const x = JSON.parse(JSON.stringify(box.get())); f(x); return box.set(x); };

const on = (ch, bad, fn) => ipcMain.on(ch, (e, ...a) => { let v = bad; try { v = fn(...a); } catch (x) { } e.returnValue = v; });
/* لا يُحفظ حساب إلا بحماية ويندوز: إن تعذّرت الكتابة المحمية يُنسى فوراً ولا يبقى في الذاكرة */
function remPut(u, pw) { if (!can() || !key(u) || !pw) return false; const ok = change(rem, x => { x.u[key(u)] = String(pw); x.hold = x.hold.filter(k => k !== key(u)); }); if (!ok) remDrop(u); return ok; }
function remDrop(u) { const k = key(u); return has(rem.get().u, k) && change(rem, x => { delete x.u[k]; x.hold = x.hold.filter(y => y !== k); }); }
/* القفل يوقف الدخول بضغطة لكل الحسابات المحفوظة، ويبقى ذلك بعد إغلاق البرنامج. فتح القفل يعيد ما كان قبله فقط، فلا يُفتح حساب ينتظر كلمة مروره من قفل سابق */
let before = [];
function remHold(on) { const x = rem.get(); if (on) before = x.hold.slice(); const h = on ? Object.keys(x.u) : before.filter(k => has(x.u, k)); if (JSON.stringify(h) !== JSON.stringify(x.hold)) change(rem, y => { y.hold = h; }); }
function register(isMain) {
  // النافذة الرئيسية وحدها تصل إلى الحسابات المحفوظة
  const onM = (ch, bad, fn) => ipcMain.on(ch, (e, ...a) => { let v = bad; try { if (isMain(e)) v = fn(...a); } catch (x) { } e.returnValue = v; });
  onM('rem:list', null, () => can() ? Object.keys(rem.get().u).map(k => ({ k, hold: rem.get().hold.includes(k) })) : null);
  onM('rem:get', '', u => { const x = rem.get(), k = key(u); return has(x.u, k) && !x.hold.includes(k) ? x.u[k] : ''; });
  onM('rem:set', false, remPut); onM('rem:del', false, remDrop);
  // كتب صاحب الحساب كلمة مروره بيده
  onM('rem:typed', false, u => rem.get().hold.includes(key(u)) && change(rem, x => { x.hold = x.hold.filter(k => k !== key(u)); }));
  on('pw:hash', '', make);
  on('pw:check', false, check);
  on('lg:wait', 0, gWait); on('lg:fail', 0, () => { gFail(); return gWait(); }); on('lg:ok', 0, () => { gOk(); return 0; });
  // الرمز الخاص بالحساب إن وُجد، وإلا ربط هذه الحاسبة
  on('cn:get', null, u => { const x = link.get(), k = has(x.links, key(u)) ? key(u) : x.cur; return k && has(x.links, k) ? { k, rt: x.links[k] } : null; });
  on('cn:set', false, (u, rt, cur) => change(link, x => { x.links[key(u)] = String(rt); if (cur) x.cur = key(u); }));
  on('cn:del', false, u => has(link.get().links, key(u)) && change(link, x => { delete x.links[key(u)]; if (x.cur === key(u)) x.cur = Object.keys(x.links)[0] || ''; }));   // حساب آخر مربوط على هذه الحاسبة يحمل ربطها
  on('cn:owner', '', () => link.get().cur);
  on('cn:move', false, d => { if (!can()) return false; return change(link, x => { Object.keys(d.links).forEach(u => { x.links[key(u)] = String(d.links[u]); }); if (d.cur) x.cur = key(d.cur); }); });
  on('old:put', false, (u, salt, hash) => change(old, x => { x.users[key(u)] = { salt, hash }; }));
  on('old:get', {}, () => old.get().users);
  on('old:del', false, u => { remDrop(u); return has(old.get().users, key(u)) && change(old, x => { delete x.users[key(u)]; }); });
  // تغيير اسم المستخدم ينقل رمزه وبصمته معه
  on('acc:rename', false, (a, b) => { const ka = key(a), kb = key(b); if (ka === kb) return true; if (has(rem.get().u, ka)) change(rem, x => { x.u[kb] = x.u[ka]; delete x.u[ka]; x.hold = x.hold.map(k => k === ka ? kb : k); }); if (has(link.get().links, ka)) change(link, x => { x.links[kb] = x.links[ka]; delete x.links[ka]; if (x.cur === ka) x.cur = kb; }); if (has(old.get().users, ka)) change(old, x => { x.users[kb] = x.users[ka]; delete x.users[ka]; }); return true; });
}
module.exports = { register, remHold, sealed };
