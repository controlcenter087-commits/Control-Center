// رفع مباشر إلى Google Drive (OAuth لتطبيقات سطح المكتب + PKCE). الصلاحية: drive.file فقط (ملفات أنشأها البرنامج).
const { app, shell, safeStorage, ipcMain } = require('electron');
const http = require('http'); const crypto = require('crypto'); const fs = require('fs'); const path = require('path');
const AUTH = process.env.FEEDER_GD_AUTH || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = process.env.FEEDER_GD_TOKEN || 'https://oauth2.googleapis.com/token';
const API = process.env.FEEDER_GD_API || 'https://www.googleapis.com';
const FOLDER = 'تشغيل وتحكم - نسخ احتياطية';
const cfgFile = () => path.join(app.getPath('userData'), 'gdrive.json');
const enc = s => { if (!s) return ''; try { if (safeStorage.isEncryptionAvailable()) return 'e:' + safeStorage.encryptString(s).toString('base64'); } catch (e) { } return 'p:' + Buffer.from(s).toString('base64'); };
const dec = s => { if (!s) return ''; try { if (s.startsWith('e:')) return safeStorage.decryptString(Buffer.from(s.slice(2), 'base64')); return Buffer.from(s.slice(2), 'base64').toString(); } catch (e) { return ''; } };
// بيانات تطبيق Google المضمّنة (اختياري): ملف gd-client.json بجانب main.js بالشكل {"cid":"...","csec":"..."}
const embedded = (() => { try { const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'gd-client.json'), 'utf8')); return j.cid && j.csec ? j : null; } catch (e) { return null; } })();
const load = () => { let c = {}; try { c = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (e) { } if (embedded) { c.cid = embedded.cid; c.csec = enc(embedded.csec); } return c; };
const save = c => fs.writeFileSync(cfgFile(), JSON.stringify(c));
let at = { t: '', exp: 0 }, folderId = '';
const b64u = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function tokenReq(params) {
  const r = await fetch(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error_description || j.error || ('HTTP ' + r.status)); return j;
}
async function access() {
  if (at.t && Date.now() < at.exp - 60000) return at.t;
  const c = load(), rt = dec(c.rt); if (!rt) throw new Error('غير مربوط بحساب Google');
  const j = await tokenReq({ client_id: c.cid, client_secret: dec(c.csec), refresh_token: rt, grant_type: 'refresh_token' });
  at = { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 }; return at.t;
}
async function api(method, url, opt = {}) {
  const tk = await access();
  const r = await fetch(url.startsWith('http') ? url : API + url, { method, headers: Object.assign({ Authorization: 'Bearer ' + tk }, opt.headers || {}), body: opt.body });
  if (opt.raw) { if (!r.ok) throw new Error('Drive HTTP ' + r.status); return Buffer.from(await r.arrayBuffer()); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || ('Drive HTTP ' + r.status)); return j;
}
const q = s => encodeURIComponent(s);
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function ensureFolder() {
  if (folderId) return folderId;
  const l = await api('GET', `/drive/v3/files?q=${q(`name='${esc(FOLDER)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id,name)&spaces=drive`);
  if (l.files && l.files[0]) return (folderId = l.files[0].id);
  const c = await api('POST', '/drive/v3/files?fields=id', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }) });
  return (folderId = c.id);
}
async function subFolder(parent, name) {
  if (!name) return parent;
  const l = await api('GET', `/drive/v3/files?q=${q(`name='${esc(name)}' and '${parent}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id)&spaces=drive`);
  if (l.files && l.files[0]) return l.files[0].id;
  return (await api('POST', '/drive/v3/files?fields=id', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] }) })).id;
}
function multipart(meta, bytes, mime) {
  const bd = 'feeder' + crypto.randomBytes(8).toString('hex');
  const head = Buffer.from(`--${bd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${bd}\r\nContent-Type: ${mime}\r\n\r\n`);
  return { type: 'multipart/related; boundary=' + bd, body: Buffer.concat([head, Buffer.from(bytes), Buffer.from(`\r\n--${bd}--`)]) };
}
async function upload(rel, bytes, mime) {
  const parts = rel.split('/'), name = parts.pop(); let parent = await ensureFolder();
  for (const p of parts) parent = await subFolder(parent, p);
  const l = await api('GET', `/drive/v3/files?q=${q(`name='${esc(name)}' and '${parent}' in parents and trashed=false`)}&fields=files(id)&spaces=drive`);
  if (l.files && l.files[0]) { const m = multipart({ name }, bytes, mime); await api('PATCH', `/upload/drive/v3/files/${l.files[0].id}?uploadType=multipart&fields=id`, { headers: { 'Content-Type': m.type }, body: m.body }); return 'updated'; }
  const m = multipart({ name, parents: [parent] }, bytes, mime); await api('POST', '/upload/drive/v3/files?uploadType=multipart&fields=id', { headers: { 'Content-Type': m.type }, body: m.body }); return 'created';
}
async function connect() {
  const c = load(); if (!c.cid || !c.csec) throw new Error('أدخل Client ID و Client Secret أولاً');
  const ver = b64u(crypto.randomBytes(32)), chal = b64u(crypto.createHash('sha256').update(ver).digest()), state = b64u(crypto.randomBytes(12));
  const srv = http.createServer(), code = new Promise((res, rej) => {
    const to = setTimeout(() => { srv.close(); rej(new Error('انتهت مهلة الربط')); }, 180000);
    srv.on('request', (rq, rs) => {
      const u = new URL(rq.url, 'http://127.0.0.1'); if (u.pathname !== '/') { rs.statusCode = 404; rs.end(); return; }
      rs.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (u.searchParams.get('state') !== state || !u.searchParams.get('code')) { rs.end('<h3 dir=rtl>فشل الربط: ' + (u.searchParams.get('error') || 'استجابة غير صالحة') + '</h3>'); clearTimeout(to); srv.close(); rej(new Error(u.searchParams.get('error') || 'فشل الربط')); return; }
      rs.end('<h3 dir=rtl style="font-family:Tahoma">تم ربط Google Drive بنجاح ✅ — يمكنك إغلاق هذه الصفحة والعودة للبرنامج.</h3>'); clearTimeout(to); srv.close(); res(u.searchParams.get('code'));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const redirect = 'http://127.0.0.1:' + srv.address().port + '/';
  const url = AUTH + '?' + new URLSearchParams({ client_id: c.cid, redirect_uri: redirect, response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file', access_type: 'offline', prompt: 'consent', code_challenge: chal, code_challenge_method: 'S256', state });
  if (process.env.FEEDER_GD_AUTOOPEN) fetch(url).catch(() => { }); else shell.openExternal(url);
  const cd = await code;
  const j = await tokenReq({ client_id: c.cid, client_secret: dec(c.csec), code: cd, code_verifier: ver, redirect_uri: redirect, grant_type: 'authorization_code' });
  if (!j.refresh_token) throw new Error('لم يُرجع Google رمز التجديد — أعد المحاولة');
  c.rt = enc(j.refresh_token); save(c); at = { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 }; folderId = '';
  return true;
}
const wrap = fn => async (e, ...a) => { try { return { ok: true, v: await fn(...a) }; } catch (x) { return { ok: false, err: String(x && x.message || x) }; } };
function register() {
  ipcMain.handle('gd:status', wrap(async () => { const c = load(); return { hasClient: !!(c.cid && c.csec), embedded: !!embedded, connected: !!c.rt, cid: c.cid ? c.cid.slice(0, 12) + '…' : '' }; }));
  ipcMain.handle('gd:setClient', wrap(async (cid, csec) => { const c = load(); c.cid = String(cid || '').trim(); c.csec = enc(String(csec || '').trim()); c.rt = ''; at = { t: '', exp: 0 }; save(c); return true; }));
  ipcMain.handle('gd:connect', wrap(connect));
  ipcMain.handle('gd:disconnect', wrap(async () => { const c = load(); c.rt = ''; save(c); at = { t: '', exp: 0 }; folderId = ''; return true; }));
  ipcMain.handle('gd:upload', wrap(async (rel, bytes, mime) => upload(rel, bytes, mime || 'application/octet-stream')));
  ipcMain.handle('gd:list', wrap(async () => {
    const f = await ensureFolder();
    const l = await api('GET', `/drive/v3/files?q=${q(`'${f}' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'`)}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime desc&pageSize=100&spaces=drive`);
    return l.files || [];
  }));
  ipcMain.handle('gd:download', wrap(async (id) => { const b = await api('GET', `/drive/v3/files/${encodeURIComponent(id)}?alt=media`, { raw: true }); return b.toString('utf8'); }));
}
module.exports = { register };
