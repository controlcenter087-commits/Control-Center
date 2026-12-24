/* بداية البرنامج: يشغّل آخر تحديث وصل من الإنترنت إن كان أحدث من المثبّت وسليماً، وإلا فالإصدار المثبّت نفسه */
const { app } = require('electron');
const path = require('path');
const update = require('./update.js');
const run = dir => { try { app.setVersion(require(path.join(dir, 'package.json')).version); } catch (e) { } require(path.join(dir, 'app-main.js')); };
const next = update.pick();
if (next) { try { run(next.dir); } catch (e) { update.refuse(next.v); app.relaunch(); app.exit(0); } } else run(__dirname);
