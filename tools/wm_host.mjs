// Test host for window clients, shared by test_browse.mjs and test_edit.mjs. Needs tools/build.py to have run.
// createHost() sets up the real kernel modules (syscall, vfs, pipe, devices) in Node on the built root image, with a second trtosfs
// instance as the /mnt/opfs mount. host.run(program) starts a client in a Worker like the kernel does and plays the window manager
// over the two pipes: CONFIGURE, mouse and key events. It rebuilds the window from the PIXELS requests and finds text on it by
// drawing the expected string with the same font in white (exact match, so a string also matches inside a longer one).
// Set TRTOS_SHOTS=<dir> to save a PNG at each png() call.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { trtosfs, memDisk } from './fs_lib.mjs';

const at = p => new URL('../' + p, import.meta.url);
const AsyncFunction = (async () => {}).constructor;
const fail = code => { throw Object.assign(Error(code), { trtos_errno: code }); };
const load = (path, ctx) => new AsyncFunction('trtos_ctx', readFileSync(at(path), 'utf8'))(ctx);
const enc = s => new TextEncoder().encode(s), dec = b => new TextDecoder().decode(b);
export const root = { uid: 0, gid: 0 };
export const EV = { CONFIGURE: 1, CLOSE: 2, BUTTON: 3, KEY: 4, MOTION: 5, LEAVE: 6, FOCUS: 7 }, PRESSED = 0x100;
export const KEY = { UP: 1114114, DOWN: 1114116, LEFT: 1114113, RIGHT: 1114115 };

export async function createHost() {
  const abi = await load('build/trtos_abi.js');
  const image = trtosfs.mount(memDisk(readFileSync(at('build/trtos_root.img'))), ['/mnt/opfs', '/dev/console', '/dev/fb0', '/dev/input0', '/dev/ptmx']);
  const mount = trtosfs.format(memDisk(), []);                       // stands in for OPFS: same operations
  const rootfs = async (op, args) => image[op](...args);
  const mounts = { '/mnt/opfs': async (op, args) => mount[op](...args) };
  const devices = new Map();
  const vfs = await load('repos/trtos-kernel/rootfs/boot/trtos_core/trtos_vfs.js', { abi, rootfs, mounts, devices, fail });
  const module = async (name, ctx) => (await load('repos/trtos-kernel/rootfs/image/lib/trtos/modules/' + name + '.js')).init({ abi, vfs, fail, ...ctx });
  const { base } = await module('devices', { devices, fb: {} });
  const pipe = await module('pipe', { base });
  const tty = await module('tty', {});
  await module('pty', { devices, base, tty });
  // Process table like the kernel's proc.js, with Node workers: spawn, exit, wait. The client under test is pid 2, its children get 3, 4, ...
  const procWorker = readFileSync(at('repos/trtos-kernel/rootfs/image/lib/trtos/modules/proc_worker.js'), 'utf8');
  const table = new Map(), crashes = [];
  let nextPid = 3, syscall;
  const reap = (parent, child, statusp) => {
    table.delete(child.pid);
    if (statusp) new DataView(parent.memory.buffer).setInt32(statusp, child.status, true);
    return child.pid;
  };
  const proc = {
    closeFile: async f => { if (--f.refs === 0) await f.release(); },
    exit: (p, status) => {
      if (p.exited) return;
      p.exited = true; p.status = status; p.worker.terminate();
      if (p.owned) for (const f of p.fds) if (f) proc.closeFile(f).catch(e => console.error(e));   // a spawned child's files go with it
      const parent = table.get(p.ppid);
      if (parent && parent.waiter && (parent.waiter.pid === -1 || parent.waiter.pid === p.pid)) {
        const { statusp, resolve } = parent.waiter;
        parent.waiter = null;
        resolve(reap(parent, p, statusp));
      }
    },
    wait: (p, pid, statusp, nohang) => {
      const kids = [...table.values()].filter(c => c.ppid === p.pid && (pid === -1 || c.pid === pid));
      if (!kids.length) fail('ECHILD');
      const done = kids.find(c => c.exited);
      if (done) return reap(p, done, statusp);
      if (nohang) return 0;
      return new Promise(resolve => { p.waiter = { pid, statusp, resolve }; });
    },
    spawn: async (path, parent, files) => {
      const p = { pid: nextPid++, ppid: parent.pid, cred: { ...parent.cred }, fds: files, owned: true, waiter: null };
      for (const f of files) if (f) f.refs++;
      table.set(p.pid, p);
      await startProc(p, await vfs.exec(p.cred, path));
      return p.pid;
    },
  };
  async function startProc(p, image) {
    p.exited = false; p.status = null;
    p.memory = new WebAssembly.Memory({ initial: 64, maximum: 256, shared: true });
    p.ctl = new Int32Array(new SharedArrayBuffer(8));
    p.worker = new Worker(`const { parentPort } = require('node:worker_threads');
      globalThis.postMessage = m => parentPort.postMessage(m);
      (0, eval)(${JSON.stringify(procWorker)});
      parentPort.on('message', d => globalThis.onmessage({ data: d }));`, { eval: true });
    p.worker.on('message', async data => {
      if (data.trtos_type === 'trtos_crash') { console.error('crash: ' + data.message); crashes.push(data.message); if (p.owned) proc.exit(p, 139); return; }
      if (data.trtos_type !== 'trtos_syscall') return;
      const result = await syscall.handle(p, data.nr, data.args);
      if (result !== undefined && !p.exited) { Atomics.store(p.ctl, 1, result); Atomics.store(p.ctl, 0, 1); Atomics.notify(p.ctl, 0); }
    });
    p.worker.postMessage({ trtos_type: 'trtos_exec', image, memory: p.memory, ctl: p.ctl, abi });
  }
  syscall = await module('syscall', { proc, pipe });

  // helpers on a trtosfs instance (image or mount), as root
  const put = (fs, path, text, mode = 0o644) => { const { handle } = fs.open(root, path, 0o101, mode); fs.write(root, handle, 0, typeof text === 'string' ? enc(text) : text, false); fs.release(root, handle); };
  const cat = (fs, path) => { const { handle } = fs.open(root, path, 0, 0); const s = dec(fs.read(root, handle, 0, 1 << 22)); fs.release(root, handle); return s; };
  const names = (fs, path) => fs.readdir(root, fs.open(root, path, 0o200000, 0).handle).map(e => e.name).filter(n => n !== '.' && n !== '..').sort();
  const has = (fs, path) => { try { fs.stat(root, path, false); return true; } catch { return false; } };   // a link counts even if dangling
  const host = { image, mount, put, cat, names, has };

  host.run = async program => {
    const [evR, evW] = pipe.create(), [reqR, reqW] = pipe.create();   // events to the client, requests from it
    const p = { pid: 2, ppid: 1, cred: root, fds: [evR, reqW], waiter: null };
    table.set(p.pid, p);
    await startProc(p, await vfs.exec(root, program));

    let W = 0, H = 0, UNIT = 2, screen = new Uint8Array(0), lastData = 0, frames = 0;
    const send = (type, a = 0, b = 0, c = 0) => evW.write(new Uint8Array(new Uint32Array([type, a, b, c]).buffer));
    (async () => {                                                    // the requests: PIXELS rebuild the window
      let acc = new Uint8Array(0);
      for (;;) {
        const chunk = await reqR.read(65536);
        if (!chunk.length) return;
        acc = Uint8Array.from([...acc, ...chunk]);
        for (;;) {
          if (acc.length < 16) break;
          const [type, a, b, c] = new Uint32Array(acc.buffer.slice(acc.byteOffset, acc.byteOffset + 16));
          assert.equal(type, 1, 'only PIXELS requests');
          const need = 16 + b * c * 4;
          if (acc.length < need) break;
          if (c === W && a + b <= H) screen.set(acc.subarray(16, need), a * W * 4);
          acc = acc.slice(need);
          lastData = Date.now();
          frames++;
        }
      }
    })();
    const settle = async () => {                                      // wait until the client has gone quiet
      const start = Date.now();
      while (Date.now() - Math.max(lastData, start) < 200) await new Promise(ok => setTimeout(ok, 20));
      assert.deepEqual(crashes, []);
    };
    // unit: the WM's; drawn: the unit the client is expected to draw text at (smaller when its toolbar would not fit the width)
    const configure = async (w, h, unit, drawn = unit) => { W = w; H = h; UNIT = drawn; screen = new Uint8Array(w * h * 4); await send(EV.CONFIGURE, w, h, unit); await settle(); };

    // ---- seeing the window ----
    const font = [...readFileSync(at('repos/trtos-sdk/include/trtos_font.h'), 'utf8').matchAll(/^\s*\{([\d, ]+)\},/gm)].map(m => m[1].split(',').map(Number));
    const WHITE = (x, y) => { const i = (y * W + x) * 4; return screen[i] === 255 && screen[i + 1] === 255 && screen[i + 2] === 255; };
    function find(text, u = UNIT) {                                   // top-left of text drawn in white at unit u, or null
      const glyph = i => font[(text.charCodeAt(i) < 32 || text.charCodeAt(i) > 126 ? 63 : text.charCodeAt(i)) - 32];
      const w = (text.length * 6 - 1) * u, h = 7 * u;
      const lit = (x, y) => { const k = Math.floor(x / u), col = Math.floor(k / 6); return k % 6 < 5 && (glyph(col)[Math.floor(y / u)] >> (4 - k % 6) & 1) === 1; };
      for (let y0 = 0; y0 + h <= H; y0++)
        for (let x0 = 0; x0 + w <= W; x0++) {
          let ok = true;
          for (let y = 0; ok && y < h; y++) for (let x = 0; x < w; x++) if (lit(x, y) !== WHITE(x0 + x, y0 + y)) { ok = false; break; }
          if (ok) return [x0, y0];
        }
      return null;
    }
    const see = text => assert.ok(find(text), 'not on screen: ' + text);
    const gone = text => assert.equal(find(text), null, 'still on screen: ' + text);
    const pixel = (x, y) => { const i = (y * W + x) * 4; return [screen[i], screen[i + 1], screen[i + 2]]; };
    let shot = 0;
    function png(name) {
      if (!process.env.TRTOS_SHOTS) return;
      mkdirSync(process.env.TRTOS_SHOTS, { recursive: true });
      const raw = Buffer.alloc((W * 4 + 1) * H);
      for (let y = 0; y < H; y++) { raw[y * (W * 4 + 1)] = 0; Buffer.from(screen.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1); }
      const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
      const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
      const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(d.length); c.writeUInt32BE(crc(b)); return Buffer.concat([n, b, c]); };
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
      writeFileSync(`${process.env.TRTOS_SHOTS}/${String(++shot).padStart(2, '0')}_${name}.png`,
        Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
    }

    // ---- the mouse and keyboard ----
    const clickAt = async (x, y) => {
      await send(EV.MOTION, x, y);
      await send(EV.BUTTON, x, y, PRESSED);
      await send(EV.BUTTON, x, y, 0);
      await settle();
    };
    const click = async text => {                                     // on the first place the text is drawn
      const spot = find(text);
      assert.ok(spot, 'nothing to click: ' + text);
      await clickAt(spot[0] + 1, spot[1] + 1);
    };
    const key = async code => { await send(EV.KEY, code, 0, PRESSED); await send(EV.KEY, code, 0, 0); await settle(); };
    const type = async text => {                                      // key presses for each character (a Unicode code point each)
      for (const ch of text) { const c = ch === '\n' ? 10 : ch.codePointAt(0); await send(EV.KEY, c, 0, PRESSED); await send(EV.KEY, c, 0, 0); }
      await settle();
    };
    return { p, send, settle, configure, find, see, gone, pixel, png, click, clickAt, key, type, frames: () => frames };
  };
  return host;
}
