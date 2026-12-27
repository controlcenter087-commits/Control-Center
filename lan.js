// الربط المباشر بين حاسبات السيطرة على الشبكة نفسها (واي فاي أو سلك على الراوتر نفسه)، دون إنترنت.
// هنا النقل وحده: العثور على الحاسبات، والتحقق من المفتاح المشترك، والتشفير (AES-256-GCM). ما يُنقل ومتى في app.html.
const { ipcMain } = require('electron');
const net = require('net'), dgram = require('dgram'), os = require('os'), crypto = require('crypto');
const PORT = +process.env.FEEDER_LAN_PORT || 47851, UDP = +process.env.FEEDER_LAN_UDP || 47852, MAX = 48 * 1024 * 1024, BEAT = 2000, DEAD = 7000, LOOP = !!process.env.FEEDER_LAN_LOOP;   // LOOP: للاختبار على جهاز واحد

/* تحديث البرنامج يمر على الاتصال نفسه برسائل من نوع u، يتولاها update.js. الإصدارات الأقدم من 1.7.42 تتجاهلها */
const link = { up: () => { }, hear: () => { }, post: (d, o) => { const c = live.get(d); return !!c && c.send(JSON.stringify(o), 'u'); }, each: () => [...live.keys()] };
let tell = () => { }, box = null, me = null, srv = null, udp = null, port = 0, timer = null, gen = 0, busyPort = 0;
const peers = new Map();   // الحاسبة ← {ip, p, next, wait, err}
const live = new Map();    // الحاسبة ← اتصال تحقق مفتاحه
const all = new Set();     // كل المقابس المفتوحة

const isPriv = ip => LOOP && /^127\./.test(ip) || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip);
/* عناوين هذه الحاسبة على الشبكات المحلية وحدها، والواي فاي منها بعلامة */
function nets() {
  const o = []; const I = os.networkInterfaces();
  Object.keys(I).forEach(n => { if (/vEthernet|VirtualBox|VMware|WSL|Docker|Hyper-V|TAP|Tailscale|ZeroTier/i.test(n)) return; (I[n] || []).forEach(a => { if ((a.family === 'IPv4' || a.family === 4) && (LOOP ? /^127\./.test(a.address) : !a.internal && isPriv(a.address))) o.push({ ip: a.address, mask: a.netmask, w: /wi-?fi|wlan|wireless|^wl|لاسلكي/i.test(n) ? 1 : 0 }); }); });
  return o;
}
const num = ip => ip.split('.').reduce((a, x) => a * 256 + (+x), 0) >>> 0, str = n => [24, 16, 8, 0].map(s => (n >>> s) & 255).join('.');
const same = (ip, l) => l.find(a => ((num(a.ip) & num(a.mask)) >>> 0) === ((num(ip) & num(a.mask)) >>> 0));
const cast = a => str((num(a.ip) | ~num(a.mask)) >>> 0);
const mac = (k, ...x) => crypto.createHmac('sha256', k).update(x.join('|')).digest();
const state = () => ({ on: !!srv, port, ips: nets().map(a => ({ ip: a.ip, w: a.w })), live: [...live.values()].map(c => ({ dev: c.dev, ip: c.ip, w: c.w })), near: [...peers].filter(([d, p]) => !live.has(d) && (p.ip || []).some(ip => same(ip, nets()))).map(([d, p]) => ({ dev: d, err: p.err || '' })) });
let lastS = '';
function paint() { const s = state(), t = JSON.stringify(s); if (t !== lastS) { lastS = t; tell('lan:state', s); } }

/* ---------- الاتصال ---------- */
function wrap(sock, out, dev) {
  const c = { sock, out, dev: '', ip: String(sock.remoteAddress || '').replace(/^::ffff:/, ''), n: crypto.randomBytes(16).toString('hex'), buf: [], len: 0, tx: 0n, rx: 0n, ok: false, seen: Date.now(), want: dev || '', g: gen };
  c.w = (same(c.ip, nets()) || {}).w || 0; all.add(c);
  sock.setNoDelay(true); sock.setTimeout(0);
  const kill = () => { if (c.dead) return; c.dead = true; all.delete(c); clearTimeout(c.t); sock.destroy(); if (live.get(c.dev) === c) { live.delete(c.dev); const p = peers.get(c.dev); if (p) { p.wait = 0; p.next = 0; } tell('lan:down', c.dev); paint(); } };
  c.kill = kill; c.t = setTimeout(() => { if (!c.ok) kill(); }, 5000);
  const raw = b => { const h = Buffer.alloc(4); h.writeUInt32BE(b.length); sock.write(Buffer.concat([h, b])); };
  const iv = n => { const b = Buffer.alloc(12); b.writeBigUInt64BE(n, 4); return b; };
  c.send = (text, k) => { if (!c.ok || c.dead) return false; const d = Buffer.from((k || 'm') + text, 'utf8'); if (d.length > MAX - 64) return false; const e = crypto.createCipheriv('aes-256-gcm', c.kt, iv(c.tx++)); raw(Buffer.concat([e.update(d), e.final(), e.getAuthTag()])); return true; };
  raw(Buffer.from(JSON.stringify({ v: 1, dev: me.dev, n: c.n })));
  const hello = b => {
    const j = JSON.parse(b.toString('utf8')); if (j.v !== 1 || !/^pc-[\w-]{5,60}$/.test(j.dev) || !/^[0-9a-f]{32}$/.test(j.n) || j.dev === me.dev || (c.want && c.want !== j.dev)) return kill();
    c.peer = j.dev; const a = out ? c.n : j.n, z = out ? j.n : c.n, da = out ? me.dev : j.dev, dz = out ? j.dev : me.dev, k = s => mac(me.key, 'feeder-lan-1', s, a, z, da, dz); c.kt = k(out ? 'a' : 'z'); c.kr = k(out ? 'z' : 'a');
    c.ok = true; c.send('', 'h');
  };
  /* أول رسالة مشفّرة تُفتح بالمفتاح نفسه تثبت أن الطرف الآخر يملكه */
  const open = b => {
    if (b.length < 17) return kill(); const d = crypto.createDecipheriv('aes-256-gcm', c.kr, iv(c.rx++)); d.setAuthTag(b.subarray(b.length - 16)); const x = Buffer.concat([d.update(b.subarray(0, b.length - 16)), d.final()]);
    c.seen = Date.now(); const k = String.fromCharCode(x[0]);
    if (!c.dev) { if (k !== 'h') return kill(); up(); return; } if (k === 'm') tell('lan:msg', c.dev, x.subarray(1).toString('utf8')); else if (k === 'u') { try { link.hear(c.dev, JSON.parse(x.subarray(1).toString('utf8'))); } catch (e) { console.error('lan upd', e); } }
  };
  /* اتصل الطرفان معاً: يبقى الاتصال الذي بدأه صاحب الرقم الأصغر عند الاثنين */
  const up = () => {
    c.dev = c.peer; clearTimeout(c.t); const o = live.get(c.dev), keep = (out ? me.dev : c.peer) < (out ? c.peer : me.dev);
    if (o && !o.dead) { if (!keep) { c.dev = ''; setTimeout(() => { c.dead || kill(); }, 300); return; } live.set(c.dev, c); o.dev = ''; setTimeout(o.kill, 300); tell('lan:down', c.dev); } else live.set(c.dev, c);
    const p = peers.get(c.dev) || {}; peers.set(c.dev, Object.assign(p, { ip: [...new Set([c.ip].concat(p.ip || []))].slice(0, 6), err: '', wait: 0 })); store(); tell('lan:up', c.dev); link.up(c.dev); paint();
  };
  sock.on('data', d => {
    if (c.dead) return; c.buf.push(d); c.len += d.length;
    try {
      while (c.len >= 4) {
        if (c.need == null) { if (c.buf[0].length < 4) c.buf = [Buffer.concat(c.buf)]; const n = c.buf[0].readUInt32BE(0); if (n > (c.dev ? MAX : 1024) || !n) return kill(); c.need = n + 4; }
        if (c.len < c.need) return; if (c.buf.length > 1) c.buf = [Buffer.concat(c.buf)];
        const f = c.buf[0].subarray(4, c.need), r = c.buf[0].subarray(c.need); c.buf = r.length ? [r] : []; c.len = r.length; c.need = null;
        if (!c.ok) hello(f); else open(f); if (c.dead) return;
      }
    } catch (e) { const p = peers.get(c.peer); if (p && !c.dev) { p.err = 'key'; tell('lan:key'); } kill(); }
  });
  sock.on('error', kill); sock.on('close', kill); sock.on('end', kill);
  return c;
}
function dial(dev, p) {
  const l = nets(), ip = (p.ip || []).filter(x => isPriv(x) && same(x, l)); if (!ip.length) { p.err = ''; return; }   // ليست على هذه الشبكة
  p.wait = Math.min((p.wait || 1500) * 1.7, 20000); p.next = Date.now() + p.wait;
  const g = gen; p.err = p.err || ''; let left = ip.length, won = false;   // للحاسبة أكثر من عنوان: أول ما يجيب يكفي
  ip.forEach(h => {
    const s = net.connect({ host: h, port: p.p || PORT }); let done = false; const t = setTimeout(() => { if (!done) { done = true; s.destroy(); bad('time'); } }, 3000);
    const bad = e => { if (--left <= 0 && !live.has(dev) && p.err !== 'key') { p.err = e; paint(); } };
    s.once('error', e => { if (!done) { done = true; clearTimeout(t); bad(e.code === 'ECONNREFUSED' ? 'ref' : 'net'); } });
    s.once('connect', () => { if (done) return; done = true; clearTimeout(t); if (g !== gen || won || live.has(dev)) { s.destroy(); return; } won = true; wrap(s, true, dev); });
  });
}

/* ---------- العثور على الحاسبات بلا إنترنت: إعلان قصير موقّع على الشبكة نفسها ---------- */
const beat = () => { const t = Math.floor(Date.now() / 1000), b = [me.dev, port, t].join('|'); return Buffer.from(b + '|' + mac(me.key, 'cast', b).toString('hex').slice(0, 32)); };
function shout() { if (!udp || !port) return; const m = beat(); nets().forEach(a => { try { udp.send(m, UDP, LOOP ? '127.255.255.255' : cast(a), () => { }); } catch (e) { } }); }
function hear(m, r) {
  const x = m.toString('utf8').split('|'); if (x.length !== 4 || x[0] === me.dev || !/^pc-[\w-]{5,60}$/.test(x[0])) return; const h = mac(me.key, 'cast', x.slice(0, 3).join('|')).toString('hex').slice(0, 32);
  if (h.length !== x[3].length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(x[3])) || !isPriv(r.address)) return;   // ساعتا الحاسبتين قد تختلفان، فلا يُرفض الإعلان بوقته: الاتصال نفسه يتحقق من المفتاح
  const p = peers.get(x[0]) || {}, was = (p.ip || [])[0] + ':' + p.p; p.ip = [...new Set([r.address].concat(p.ip || []))].slice(0, 6); p.p = +x[1] || PORT; if (was !== p.ip[0] + ':' + p.p) { p.next = 0; p.wait = 0; } peers.set(x[0], p);
}

/* ---------- التشغيل ---------- */
function tick() {
  if (!me) return; const n = Date.now();
  [...all].forEach(c => { if (c.ok && c.dev) { if (n - c.seen > DEAD) c.kill(); else c.send('', 'b'); } });
  peers.forEach((p, d) => { if (!live.has(d) && n >= (p.next || 0)) dial(d, p); });
  if (!(tick.n = ((tick.n || 0) + 1) % ([...peers.keys()].some(d => !live.has(d)) || !live.size ? 3 : 15))) shout();
  if (!srv && n > busyPort) listen(); paint();
}
function listen(k) {
  k = k || 0; const g = gen, s = net.createServer(x => { if (!me || all.size > 24 || !isPriv(String(x.remoteAddress).replace(/^::ffff:/, ''))) { x.destroy(); return; } wrap(x, false); });
  srv = s; s.on('error', e => { if (srv !== s) return; srv = null; port = 0; if (e.code === 'EADDRINUSE' && k < 5) listen(k + 1); else busyPort = Date.now() + 30000; });
  s.listen(PORT + k, LOOP ? '127.0.0.1' : '0.0.0.0', () => { if (g !== gen) { s.close(); return; } port = PORT + k; if (me) { shout(); paint(); } });
}
function stop() { gen++; clearInterval(timer); timer = null; [...live.keys()].forEach(d => tell('lan:down', d)); [...all].forEach(c => { c.dev = ''; c.kill(); }); live.clear(); if (srv) { try { srv.close(); } catch (e) { } srv = null; } if (udp) { try { udp.close(); } catch (e) { } udp = null; } port = 0; me = null; lastS = ''; }
/* المفتاح وآخر العناوين محفوظة بحماية ويندوز، فيعود الربط المحلي حتى لو فُتح البرنامج والإنترنت مقطوع */
function store() { if (!me) return; const o = {}; peers.forEach((p, d) => { o[d] = { ip: p.ip, p: p.p }; }); const s = JSON.stringify([me.dev, me.k, me.ver, o]); if (s !== store.s) { store.s = s; box.set({ dev: me.dev, key: me.k, ver: me.ver, peers: o }); } }
function start(o) {
  const sv = box.get(), key = o.key || (sv.dev === o.dev ? sv.key : ''); if (!/^pc-[\w-]{5,60}$/.test(o.dev) || !/^[0-9a-f]{64}$/.test(key || '')) return { ok: false, e: 'key' };
  if (me && (me.k !== key || me.dev !== o.dev)) stop();
  if (!me) { me = { dev: o.dev, k: key, key: Buffer.from(key, 'hex'), ver: o.ver || sv.ver || 0 }; peers.clear(); if (sv.dev === o.dev) Object.keys(sv.peers || {}).forEach(d => peers.set(d, Object.assign({}, sv.peers[d]))); }
  if (o.ver) me.ver = o.ver;
  if (Array.isArray(o.peers)) { const h = new Set(o.peers.map(x => x.dev)); [...peers.keys()].forEach(d => { if (!h.has(d) && !live.has(d)) peers.delete(d); }); o.peers.forEach(x => { const p = peers.get(x.dev) || {}, ip = ((x.a || {}).ip || []).filter(i => typeof i === 'string' && isPriv(i)).slice(0, 6); if (x.dev === o.dev || !ip.length) return; if (JSON.stringify(p.src) !== JSON.stringify(x.a)) { p.src = x.a; p.ip = ip; p.p = +x.a.p || PORT; p.next = 0; p.wait = 0; } peers.set(x.dev, p); }); }
  if (!timer) {
    gen++; listen(); timer = setInterval(tick, BEAT);
    try { udp = dgram.createSocket({ type: 'udp4', reuseAddr: true }); udp.on('error', () => { try { udp.close(); } catch (e) { } udp = null; }); udp.on('message', (m, r) => { try { if (me) hear(m, r); } catch (e) { } }); udp.bind(UDP, () => { try { udp.setBroadcast(true); shout(); } catch (e) { } }); } catch (e) { udp = null; }
    setTimeout(tick, 150);
  }
  store(); return { ok: true, ver: me.ver };
}
function register(isMain, send, sealed) {
  tell = send; box = sealed('lan.dat', () => ({ dev: '', key: '', ver: 0, peers: {} }));
  const on = (ch, bad, fn) => ipcMain.on(ch, (e, ...a) => { let v = bad; try { if (isMain(e)) v = fn(...a); } catch (x) { } e.returnValue = v; });
  on('lan:start', { ok: false }, start); on('lan:stop', false, () => { stop(); return true; });
  on('lan:forget', false, () => { stop(); peers.clear(); store.s = ''; return box.set({ dev: '', key: '', ver: 0, peers: {} }); });
  on('lan:state', null, state); on('lan:nets', [], () => nets().map(a => ({ ip: a.ip, w: a.w })));
  ipcMain.on('lan:send', (e, dev, text) => { if (!isMain(e)) return; const c = live.get(dev); if (c) c.send(String(text)); });
}
module.exports = { register, stop, link };
