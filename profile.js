// مجلد بيانات خاص بهذا البرنامج، مع نقل بيانات برنامج FeederApp السابق في أول تشغيل (نسخ فقط، الأصل لا يتغيّر).
const fs = require('fs'); const path = require('path');
const OLD_NAME = 'برنامج تشغيل المغذيات', NEW_NAME = 'FeederControl', MARK = 'migrated.json';
const SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache', 'Crashpad', 'blob_storage', 'lockfile', 'LOCK', 'SingletonLock', 'SingletonCookie', 'SingletonSocket', 'DevToolsActivePort']);

// ويندوز يمنع فتح هذه الملفات للكتابة ما دام البرنامج السابق يعمل
function locked(f) { try { fs.closeSync(fs.openSync(f, 'r+')); return false; } catch (e) { return e.code !== 'ENOENT'; } }
function inUse(oldDir) {
  if (process.platform !== 'win32') { try { fs.lstatSync(path.join(oldDir, 'SingletonLock')); return true; } catch (e) { return false; } }
  return locked(path.join(oldDir, 'lockfile')) || locked(path.join(oldDir, 'Local Storage', 'leveldb', 'LOCK'));
}
function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const d of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(d.name)) continue;
    const a = path.join(src, d.name), b = path.join(dst, d.name);
    if (d.isDirectory()) copyTree(a, b);
    else if (d.isFile()) { fs.copyFileSync(a, b); if (fs.statSync(a).size !== fs.statSync(b).size) throw new Error('نسخة غير مكتملة: ' + d.name); }
  }
}
// الناتج: done (سبق النقل) | none (لا يوجد برنامج سابق) | empty (مجلده موجود بلا بيانات) | busy (البرنامج السابق مفتوح) | copied
function migrate(oldDir, newDir) {
  if (fs.existsSync(path.join(newDir, MARK))) return 'done';
  const mark = from => { fs.mkdirSync(newDir, { recursive: true }); fs.writeFileSync(path.join(newDir, MARK), JSON.stringify({ from, at: new Date().toISOString() })); };
  if (!fs.existsSync(path.join(oldDir, 'Local Storage'))) { mark(''); return fs.existsSync(oldDir) ? 'empty' : 'none'; }
  if (inUse(oldDir)) return 'busy';
  // تُجهَّز النسخة كاملة بجانب المجلد ثم تحل محله دفعة واحدة. مجلد بلا علامة النقل لم يُستعمل بعد، فهو بقايا محاولة لم تكتمل
  const tmp = newDir + '.copying', junk = newDir + '.incomplete';
  fs.rmSync(tmp, { recursive: true, force: true });
  copyTree(oldDir, tmp);
  fs.writeFileSync(path.join(tmp, MARK), JSON.stringify({ from: oldDir, at: new Date().toISOString() }));
  if (fs.existsSync(newDir)) { fs.rmSync(junk, { recursive: true, force: true }); fs.renameSync(newDir, junk); }
  fs.renameSync(tmp, newDir);
  try { fs.rmSync(junk, { recursive: true, force: true }); } catch (e) { }
  return 'copied';
}
module.exports = { migrate, OLD_NAME, NEW_NAME };
