const { app, BrowserWindow, Menu, dialog, shell, ipcMain, screen, session } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const gdrive = require('./gdrive.js');
const secure = require('./secure.js');
const lan = require('./lan.js');
const live = require('./live.js'), site = require('./site.js');

const profile = require('./profile.js');
const update = require('./update.js');

// بيانات البرنامج في مجلد مستقل عن برنامج FeederApp السابق
const DATA = process.env.FEEDER_DATA_ROOT || app.getPath('appData');
const HOME = path.join(DATA, profile.NEW_NAME);
// يجري النقل هنا، قبل أن يفتح Chromium أي ملف في مجلد البيانات، لأن ويندوز يقفل الملفات المفتوحة
let moved, movedErr = '';
try { moved = profile.migrate(path.join(DATA, profile.OLD_NAME), HOME); } catch (e) { moved = 'error'; movedErr = String(e && e.message || e); }
const blocked = moved === 'busy' || moved === 'error';
// عند تعذّر النقل يعمل التنبيه من مجلد مؤقت حتى يبقى مجلد البيانات حراً لإعادة المحاولة
app.setPath('userData', blocked ? HOME + '.setup' : HOME);
app.setAppUserModelId('iq.anbar.feedercontrol');
const primary = app.requestSingleInstanceLock();
if (!primary) app.exit(0); else update.started();

function dataReady() {
  if (moved === 'empty') dialog.showMessageBoxSync({ type: 'info', title: 'نقل البيانات', buttons: ['متابعة'], message: 'لم توجد بيانات محفوظة في برنامج FeederApp السابق.', detail: 'سيبدأ البرنامج جديداً. يمكنك إدخال بياناتك من القائمة ثم «استرجاع».' });
  if (!blocked) { fs.rm(HOME + '.setup', { recursive: true, force: true }, () => { }); return true; }
  const busy = moved === 'busy';
  const b = dialog.showMessageBoxSync({
    type: 'warning', title: 'نقل البيانات', buttons: ['إعادة المحاولة', 'إغلاق'], defaultId: 0, cancelId: 1, noLink: true,
    message: busy ? 'برنامج FeederApp السابق مفتوح الآن.' : 'تعذّر نقل بيانات البرنامج السابق.',
    detail: busy ? 'أغلق كل نوافذه ثم اضغط «إعادة المحاولة» لتُنسخ بياناتك إلى البرنامج الجديد. البيانات الأصلية لا تتغيّر.' : 'البيانات الأصلية لم تتغيّر.\n' + movedErr
  });
  if (b === 0) app.relaunch();
  app.exit(0); return false;
}

/* لا تُفتح داخل البرنامج أي صفحة سوى صفحاته: لا رابط ولا إطار ولا نافذة منبثقة ولا ملف يُسقط على النافذة */
const OWN = ['app.html', 'prompt.html', 'live-login.html'].map(f => pathToFileURL(path.join(__dirname, f)).href);
const ownUrl = u => u === '' || /^about:(blank|srcdoc)$/.test(u) || OWN.includes(String(u).split(/[?#]/)[0]);
app.on('web-contents-created', (e, c) => {
  const stop = d => { if (!ownUrl(d.url) && !live.owns(c, d.url) && !site.owns(c, d.url)) d.preventDefault(); };   // نافذة صفحة الجهاز تبقى داخل عنوان الجهاز وحده
  c.on('will-navigate', stop); c.on('will-frame-navigate', stop); c.on('will-redirect', stop);
  c.on('will-attach-webview', x => x.preventDefault());
  c.setWindowOpenHandler(() => ({ action: 'deny' }));   // النوافذ التابعة لا تفتح غيرها؛ النافذة الرئيسية لها قاعدتها أدناه
});
app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: ['mainFrame', 'subFrame'].includes(d.resourceType) && !ownUrl(d.url) })));

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 850, show: false, autoHideMenuBar: true, backgroundColor: '#1f4e79',
    title: 'تشغيل وتحكم', icon: path.join(__dirname, 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false, preload: path.join(__dirname, 'preload.js') }
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'app.html'));
  // maximize() تُظهر النافذة فوراً على ويندوز، فلا تُستدعى قبل أن تكون شاشة الدخول جاهزة للعرض
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  // popup windows (tree, last times, print) open inside the app; nothing outside it opens
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!ownUrl(url)) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: { width: 1200, height: 800, autoHideMenuBar: true, webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false, preload: path.join(__dirname, 'preload.js') } } };
  });
  win.webContents.on('did-create-window', cw => cw.maximize());
  win.on('closed', () => { win = null; live.end(); site.end(); closeOthers(); });   // إغلاق النافذة الرئيسية ينهي البرنامج، فلا تبقى نافذة بصلاحية من أغلقها
}
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => { if (!primary || !dataReady()) return; gdrive.register(); secure.register(isMain); lan.register(isMain, (c, a, b) => { if (win && !win.isDestroyed()) win.webContents.send(c, a, b); }, secure.sealed); live.register(isMain, () => win, secure.sealed); site.register(isMain, () => win, secure.sealed); update.register((c, d) => { if (win && !win.isDestroyed()) win.webContents.send(c, d); }, lan.link, site); createWindow(); });
app.on('window-all-closed', () => { live.end(); site.end(); lan.stop(); app.quit(); });

/* نسخ الملفات إلى مجلد يختاره المستخدم (مثلاً مجلد Google Drive المزامن) */
const cfgFile = () => path.join(app.getPath('userData'), 'cloud-folder.json');
const getDir = () => { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')).dir || ''; } catch (e) { return ''; } };
// ما حُفظ قبل لحظات يُكتب على القرص أولاً
ipcMain.handle('app:relaunch', () => { try { session.defaultSession.flushStorageData(); } catch (e) { } setTimeout(() => { app.relaunch(); app.exit(0); }, 500); });
ipcMain.handle('fs:get', () => getDir());
// يكتب ما حفظته الصفحات على القرص فوراً بدل انتظار موعده
ipcMain.handle('store:flush', () => { try { session.defaultSession.flushStorageData(); return true; } catch (e) { return false; } });
ipcMain.handle('fs:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'اختر مجلد النسخ (مثلاً مجلد Google Drive)', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return getDir();
  fs.writeFileSync(cfgFile(), JSON.stringify({ dir: r.filePaths[0] }));
  return r.filePaths[0];
});
ipcMain.handle('fs:open', () => { const d = getDir(); if (d) shell.openPath(d); return !!d; });
ipcMain.handle('fs:write', (e, rel, bytes) => {
  const dir = getDir(); if (!dir) throw new Error('no-folder');
  const target = path.resolve(dir, rel);
  if (target !== dir && !target.startsWith(path.resolve(dir) + path.sep)) throw new Error('bad-path');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, Buffer.from(bytes));
  return target;
});

/* نسخة كاملة قبل تجهيز المعرفات الثابتة: تُكتب ثم تُقرأ للتحقق، ولا يبدأ التجهيز بدونها */
const safeCopy = (e, text, sub, name, base) => {
  try {
    const dir = path.join(base || app.getPath('userData'), sub), file = path.join(dir, name + '.json'), tmp = file + '.tmp';
    fs.mkdirSync(dir, { recursive: true });
    const fd = fs.openSync(tmp, 'w'); try { fs.writeFileSync(fd, String(text), 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (fs.readFileSync(tmp, 'utf8') !== String(text)) throw new Error('verify');
    fs.renameSync(tmp, file); e.returnValue = { ok: true, file };
  } catch (x) { e.returnValue = { ok: false, err: 'backup' }; }
};
ipcMain.on('ids:premig', (e, text) => safeCopy(e, text, 'ids-backup', 'before-ids_' + new Date().toLocaleDateString('sv-SE')));
// نسخة كاملة قبل أن تأخذ هذه الحاسبة البيانات المشتركة
ipcMain.on('sync:bak', (e, text) => safeCopy(e, text, 'sync-backup', 'before-share_' + new Date().toLocaleString('sv-SE').replace(/[ :]/g, '-')));
// نسخة كاملة قبل تصفير السجلات: في مجلد البرنامج، وعلى حاسبة من صفّر في التنزيلات أيضاً. كلتاهما تُقرأ للتحقق
ipcMain.on('reset:bak', (e, text, own) => {
  const n = 'before-reset_' + new Date().toLocaleString('sv-SE').replace(/[ :]/g, '-'), a = {}; safeCopy(a, text, 'reset-backup', n);
  if (own && a.returnValue.ok) { const b = {}; safeCopy(b, text, '', 'نسخة_قبل_التصفير_' + n.slice(13), app.getPath('downloads')); if (b.returnValue.ok) a.returnValue.file = b.returnValue.file; }
  e.returnValue = a.returnValue;
});
// نسخة كاملة قبل الرجوع إلى الإصدار السابق
ipcMain.on('back:bak', (e, text) => safeCopy(e, text, 'rollback-backup', 'before-back_' + new Date().toLocaleString('sv-SE').replace(/[ :]/g, '-')));

/* عند تسجيل الخروج: تُغلق كل نافذة عدا الرئيسية */
function closeOthers() { BrowserWindow.getAllWindows().forEach(w => { if (w !== win && !w.isDestroyed()) w.close(); }); }
const isMain = e => !!win && !win.isDestroyed() && e.sender === win.webContents;
ipcMain.on('win:closeOthers', e => { if (isMain(e)) { live.stop(); site.stop(); locked = false; hidden = []; closeOthers(); } });
/* قفل الخمول: تُخفى النوافذ المستقلة ثم تعود كما كانت عند فتح القفل */
let locked = false, hidden = [];
ipcMain.on('win:lock', (e, on) => {
  if (!isMain(e)) return; locked = !!on; try { secure.remHold(locked); } catch (x) { }
  if (locked) { hidden = BrowserWindow.getAllWindows().filter(w => w !== win && !(ask && w === ask.w) && w.isVisible()); hidden.forEach(w => w.hide()); }
  else { hidden.forEach(w => { if (!w.isDestroyed()) w.showInactive(); }); hidden = []; }
});

/* نسخة داخلية من قائمة الحسابات، يعيدها البرنامج إذا تلفت القائمة الأصلية */
const accFile = () => path.join(app.getPath('userData'), 'accounts-safe.json');
ipcMain.on('acc:save', (e, text) => {
  try {
    const d = JSON.parse(text); if (!Array.isArray(d.users) || !d.users.length) return;
    let cur = ''; try { cur = fs.readFileSync(accFile(), 'utf8'); } catch (x) { } if (cur === text) return;
    const tmp = accFile() + '.tmp'; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, accFile());
  } catch (x) { }
});
ipcMain.on('acc:load', e => { try { e.returnValue = fs.readFileSync(accFile(), 'utf8'); } catch (x) { e.returnValue = ''; } });

/* نافذة البطاقات العلوية: تفتح على الشاشة الثانية وتتذكر موقعها */
let cardsWin = null;
const cbFile = () => path.join(app.getPath('userData'), 'cards-bounds.json');
function cardsTarget() {
  const ds = screen.getAllDisplays();
  try {
    const b = JSON.parse(fs.readFileSync(cbFile(), 'utf8'));
    if (b && b.bounds && ds.some(d => { const a = d.bounds; return b.bounds.x >= a.x - 20 && b.bounds.x < a.x + a.width && b.bounds.y >= a.y - 20 && b.bounds.y < a.y + a.height; })) return b;
  } catch (e) { }
  const cur = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  const other = ds.find(d => d.id !== cur.id);
  if (other) return { bounds: other.workArea, max: true };
  return { bounds: { x: cur.workArea.x + 60, y: cur.workArea.y + 60, width: 1100, height: 650 }, max: false };
}
ipcMain.handle('cards:open', () => {
  if (locked) return false;
  if (cardsWin && !cardsWin.isDestroyed()) { cardsWin.focus(); return true; }
  const tg = cardsTarget();
  cardsWin = new BrowserWindow({ ...tg.bounds, show: false, autoHideMenuBar: true, title: 'البطاقات العلوية', webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false, preload: path.join(__dirname, 'preload.js') } });
  cardsWin.setMenuBarVisibility(false);
  if (tg.max) cardsWin.maximize();
  cardsWin.loadFile(path.join(__dirname, 'app.html'), { hash: 'win=cards' });
  cardsWin.once('ready-to-show', () => cardsWin.show());
  cardsWin.webContents.on('before-input-event', (ev, inp) => { if (inp.type === 'keyDown' && inp.key === 'F11') { ev.preventDefault(); cardsWin.setFullScreen(!cardsWin.isFullScreen()); } });
  const saveB = () => { try { if (cardsWin.isFullScreen()) return; fs.writeFileSync(cbFile(), JSON.stringify({ bounds: cardsWin.getNormalBounds(), max: cardsWin.isMaximized() })); } catch (e) { } };
  cardsWin.on('close', saveB); cardsWin.on('moved', saveB); cardsWin.on('resized', saveB);
  cardsWin.on('closed', () => { cardsWin = null; });
  return true;
});

/* النوافذ المنفصلة: شجرة التغذية واللوحة الحية والخريطة. تفتح بإطارها وزر إغلاقها، ولا تفتح بملء الشاشة أبداً،
   وتعود إلى حيث تركها المستخدم. F11 لملء الشاشة، وEsc أو F11 لإنهائه */
const DET = { tree: ['tree-bounds.json', 'شجرة التغذية', '#040912'], lvb: ['board-bounds.json', 'اللوحة الحية', '#050b18'], geo: ['map-bounds.json', 'الخريطة الإدارية', '#eef2f7'] }, detW = {};
const detLive = k => detW[k] && !detW[k].isDestroyed() ? detW[k] : null;
function detTarget(k) {
  let b = null; try { b = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), DET[k][0]), 'utf8')); } catch (e) { }
  const r = b && b.bounds, ok = r && ['x', 'y', 'width', 'height'].every(q => Number.isFinite(r[q])) && r.width > 0 && r.height > 0;
  const d = ok ? screen.getDisplayMatching(r) : win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay(), a = d.workArea, n = 40 * (Object.keys(DET).indexOf(k) + 1);
  // المقاس والمكان داخل الشاشة دائماً، حتى يبقى شريط العنوان وزر الإغلاق ظاهرين
  const w = Math.round(Math.min(a.width, Math.max(600, ok ? r.width : Math.min(1300, a.width - 160)))), h = Math.round(Math.min(a.height, Math.max(400, ok ? r.height : Math.min(800, a.height - 160))));
  const at = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, hi)));
  return { bounds: { x: at(ok ? r.x : a.x + n, a.x, a.x + a.width - w), y: at(ok ? r.y : a.y + n, a.y, a.y + a.height - h), width: w, height: h }, max: !!(ok && b.max) };
}
function detOpen(k) {
  if (locked || !Object.hasOwn(DET, k)) return false;
  let w = detLive(k); if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); return true; }
  const tg = detTarget(k), [file, title, backgroundColor] = DET[k];
  w = detW[k] = new BrowserWindow({ ...tg.bounds, show: false, autoHideMenuBar: true, backgroundColor, title, icon: path.join(__dirname, 'icon.png'), webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false, preload: path.join(__dirname, 'preload.js') } });
  w.setMenuBarVisibility(false);
  w.once('ready-to-show', () => { if (w.isDestroyed() || locked) { if (!w.isDestroyed()) hidden.push(w); return; } if (tg.max) w.maximize(); w.show(); });
  w.loadFile(path.join(__dirname, 'app.html'), { hash: 'win=pg&t=' + k });
  w.webContents.on('before-input-event', (ev, inp) => { if (inp.type !== 'keyDown') return; if (inp.key === 'F11') { ev.preventDefault(); w.setFullScreen(!w.isFullScreen()); } else if (inp.key === 'Escape' && w.isFullScreen()) { ev.preventDefault(); w.setFullScreen(false); } });
  const save = () => { try { if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return; fs.writeFileSync(path.join(app.getPath('userData'), file), JSON.stringify({ bounds: w.getNormalBounds(), max: w.isMaximized() })); } catch (e) { } };
  ['close', 'moved', 'resized', 'maximize', 'unmaximize'].forEach(n => w.on(n, save));
  w.on('closed', () => { if (detW[k] === w) detW[k] = null; });
  return true;
}
ipcMain.handle('det:open', (e, k) => detOpen(String(k)));
ipcMain.on('det:has', (e, k) => { e.returnValue = !!(Object.hasOwn(DET, k) && detLive(k)); });
ipcMain.on('det:main', () => { if (win && !win.isDestroyed() && !locked) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
ipcMain.on('win:me', (e, a) => { const w = Object.values(detW).find(x => x && !x.isDestroyed() && x.webContents === e.sender); if (!w) return; if (a === 'close') w.close(); else if (a === 'full') w.setFullScreen(!w.isFullScreen()); });

/* نافذة إدخال تقوم مقام prompt() */
let ask = null;
ipcMain.on('ask:prompt', (e, msg, def) => {
  if (ask) { e.returnValue = null; return; }
  const parent = BrowserWindow.fromWebContents(e.sender) || win;
  const w = new BrowserWindow({ parent, modal: true, width: 460, height: 240, useContentSize: true, resizable: false, minimizable: false, maximizable: false, autoHideMenuBar: true, show: false, title: 'إدخال', webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false, preload: path.join(__dirname, 'prompt-preload.js') } });
  ask = { w, msg, def, val: null };
  w.once('ready-to-show', () => w.show());
  w.on('closed', () => { const v = ask.val; ask = null; e.returnValue = v; });
  w.loadFile(path.join(__dirname, 'prompt.html'));
});
ipcMain.handle('ask:get', e => (ask && e.sender === ask.w.webContents) ? { msg: ask.msg, def: ask.def } : { msg: '', def: '' });
ipcMain.on('ask:done', (e, v) => { if (ask && e.sender === ask.w.webContents) { ask.val = typeof v === 'string' ? v : null; ask.w.close(); } });
