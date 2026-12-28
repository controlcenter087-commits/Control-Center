const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('nativeFS', {
  pickFolder: () => ipcRenderer.invoke('fs:pick'),
  getFolder: () => ipcRenderer.invoke('fs:get'),
  writeFile: (rel, bytes) => ipcRenderer.invoke('fs:write', rel, bytes),
  preMig: text => ipcRenderer.sendSync('ids:premig', String(text)),
  syncBak: text => ipcRenderer.sendSync('sync:bak', String(text)),
  backBak: text => ipcRenderer.sendSync('back:bak', String(text)),
  openFolder: () => ipcRenderer.invoke('fs:open'),
  flushStore: () => ipcRenderer.invoke('store:flush'),
  accSave: text => ipcRenderer.send('acc:save', String(text)),
  accLoad: () => ipcRenderer.sendSync('acc:load'),
  sec: {
    hash: (pw, salt) => ipcRenderer.sendSync('pw:hash', String(pw), String(salt)),
    check: (pw, salt, hash) => ipcRenderer.sendSync('pw:check', String(pw), String(salt), String(hash)),
    wait: () => ipcRenderer.sendSync('lg:wait'),
    fail: () => ipcRenderer.sendSync('lg:fail'),
    ok: () => ipcRenderer.sendSync('lg:ok'),
    linkGet: u => ipcRenderer.sendSync('cn:get', String(u)),
    linkSet: (u, rt, cur) => ipcRenderer.sendSync('cn:set', String(u), String(rt), !!cur),
    linkDel: u => ipcRenderer.sendSync('cn:del', String(u)),
    linkOwner: () => ipcRenderer.sendSync('cn:owner'),
    linkMove: d => ipcRenderer.sendSync('cn:move', d),
    oldPut: (u, salt, hash) => ipcRenderer.sendSync('old:put', String(u), String(salt), String(hash)),
    oldGet: () => ipcRenderer.sendSync('old:get'),
    oldDel: u => ipcRenderer.sendSync('old:del', String(u)),
    remList: () => ipcRenderer.sendSync('rem:list'),
    remGet: u => ipcRenderer.sendSync('rem:get', String(u)),
    remSet: (u, pw) => ipcRenderer.sendSync('rem:set', String(u), String(pw)),
    remDel: u => ipcRenderer.sendSync('rem:del', String(u)),
    remTyped: u => ipcRenderer.sendSync('rem:typed', String(u)),
    rename: (a, b) => ipcRenderer.sendSync('acc:rename', String(a), String(b))
  },
  closeOthers: () => ipcRenderer.send('win:closeOthers'),
  lockWins: on => ipcRenderer.send('win:lock', !!on),
  relaunch: () => ipcRenderer.invoke('app:relaunch'),
  upd: {
    up: () => ipcRenderer.send('upd:up'),
    get: () => ipcRenderer.sendSync('upd:get'),
    check: () => ipcRenderer.invoke('upd:check'),
    gate: g => ipcRenderer.invoke('upd:gate', g),
    back: () => ipcRenderer.sendSync('upd:back'),
    info: () => ipcRenderer.sendSync('upd:info'),
    on: f => ipcRenderer.on('upd:ready', (e, d) => f(d))
  },
  lan: {
    start: o => ipcRenderer.sendSync('lan:start', o),
    stop: () => ipcRenderer.sendSync('lan:stop'),
    forget: () => ipcRenderer.sendSync('lan:forget'),
    state: () => ipcRenderer.sendSync('lan:state'),
    nets: () => ipcRenderer.sendSync('lan:nets'),
    send: (dev, text) => ipcRenderer.send('lan:send', String(dev), String(text)),
    on: f => ['up', 'down', 'msg', 'state', 'key'].forEach(n => ipcRenderer.on('lan:' + n, (e, a, b) => f(n, a, b)))
  },
  live: { open: h => ipcRenderer.sendSync('live:open', String(h)), start: () => ipcRenderer.sendSync('live:start'), auto: () => ipcRenderer.sendSync('live:auto'), hot: a => ipcRenderer.sendSync('live:hot', a), cfg: o => ipcRenderer.sendSync('live:cfg', o), forget: () => ipcRenderer.sendSync('live:forget'), logs: () => ipcRenderer.sendSync('live:logs'), stop: () => ipcRenderer.sendSync('live:stop'), state: () => ipcRenderer.sendSync('live:state'), scan: () => ipcRenderer.sendSync('live:scan'), hours: () => ipcRenderer.sendSync('live:hours'), rows: () => ipcRenderer.sendSync('live:rows'), far: v => ipcRenderer.sendSync('live:far', !!v), farPut: o => ipcRenderer.sendSync('live:farPut', o), day: a => ipcRenderer.sendSync('live:day', a), learn: () => ipcRenderer.sendSync('live:learn'), learnPut: (t, w) => ipcRenderer.sendSync('live:learnPut', String(t), !!w), temp: () => ipcRenderer.sendSync('live:temp'), mon: m => ipcRenderer.sendSync('live:mon', String(m)), monPut: (m, t) => ipcRenderer.sendSync('live:monPut', String(m), String(t)), map: () => ipcRenderer.sendSync('live:map'), mapPut: t => ipcRenderer.sendSync('live:mapPut', String(t)), look: (w, a) => ipcRenderer.sendSync('live:look', w, a),
    site: { open: h => ipcRenderer.sendSync('site:open', String(h)), auto: () => ipcRenderer.sendSync('site:auto'), stop: () => ipcRenderer.sendSync('site:stop'), forget: () => ipcRenderer.sendSync('site:forget'), chrome: h => ipcRenderer.sendSync('site:chrome', String(h || '')), ext: () => ipcRenderer.sendSync('site:ext'), extOff: () => ipcRenderer.sendSync('site:extOff'), state: () => ipcRenderer.sendSync('site:state') },
    two: { open: h => ipcRenderer.sendSync('live2:open', String(h)), start: () => ipcRenderer.sendSync('live2:start'), stop: () => ipcRenderer.sendSync('live2:stop'), forget: () => ipcRenderer.sendSync('live2:forget'), scan: () => ipcRenderer.sendSync('live2:scan'), state: () => ipcRenderer.sendSync('live2:state') } },
  det: k => ipcRenderer.invoke('det:open', String(k)),
  detHas: k => ipcRenderer.sendSync('det:has', String(k)),
  detMain: () => ipcRenderer.send('det:main'),
  me: a => ipcRenderer.send('win:me', String(a)),
  openCards: () => ipcRenderer.invoke('cards:open'),
  gd: {
    status: () => ipcRenderer.invoke('gd:status'),
    setClient: (a, b) => ipcRenderer.invoke('gd:setClient', a, b),
    connect: () => ipcRenderer.invoke('gd:connect'),
    disconnect: () => ipcRenderer.invoke('gd:disconnect'),
    upload: (rel, bytes, mime) => ipcRenderer.invoke('gd:upload', rel, bytes, mime),
    list: () => ipcRenderer.invoke('gd:list'),
    download: id => ipcRenderer.invoke('gd:download', id)
  }
});
// بديل prompt() غير المدعوم في برامج سطح المكتب
contextBridge.exposeInMainWorld('nativePrompt', (msg, def) => ipcRenderer.sendSync('ask:prompt', String(msg == null ? '' : msg), String(def == null ? '' : def)));
