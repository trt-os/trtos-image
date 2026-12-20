// Tests the pty and tty kernel modules (the real ones, in Node, no wasm): ptmx/pts opening, the line discipline (canonical editing, echo,
// output processing, raw mode, VMIN/VTIME, EOF), termios and window size ioctls, poll bits and hang-up. Needs tools/build.py to have run.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const at = p => new URL('../' + p, import.meta.url);
const AsyncFunction = (async () => {}).constructor;
const fail = code => { throw Object.assign(Error(code), { trtos_errno: code }); };
const load = (path, ctx) => new AsyncFunction('trtos_ctx', readFileSync(at(path), 'utf8'))(ctx);
const abi = await load('build/trtos_abi.js'), { C } = abi;
const devices = new Map();
const module = async (name, ctx) => (await load('repos/trtos-kernel/rootfs/image/lib/trtos/modules/' + name + '.js')).init({ abi, fail, ...ctx });
const { base } = await module('devices', { devices, fb: {} });
const tty = await module('tty', {});
await module('pty', { devices, base, tty });

const enc = s => new TextEncoder().encode(s), str = b => new TextDecoder().decode(b);
const view = new DataView(new ArrayBuffer(256));
const errno = async fn => { try { await fn(); } catch (e) { return e.trtos_errno; } return null; };
const readNow = async (f, len = 256) => (f.poll() & C.POLLIN) ? str(await f.read(len)) : '<blocked>';   // never leaves a read pending
const termios = (f, edit) => { f.ioctl(C.TCGETS, view, 0); if (edit) { edit(); f.ioctl(C.TCSETS, view, 0); } };

const m = devices.get('/dev/ptmx')();
assert.equal(m.ioctl(C.TIOCGPTN, view, 0), 0);
const n = view.getUint32(0, true);
assert.equal(n, 0, 'first pty is 0');
assert.equal(await errno(() => devices.get('/dev/pts/0')()), 'EIO', 'locked slave');
view.setInt32(0, 0, true);
m.ioctl(C.TIOCSPTLCK, view, 0);
const s = devices.get('/dev/pts/0')();
assert.equal(devices.has('/dev/pts/1'), false);
devices.get('/dev/ptmx')().ioctl(C.TIOCGPTN, view, 0);
assert.equal(view.getUint32(0, true), 1, 'second pty is 1');

// canonical mode: line editing and echo
await m.write(enc('hello\r'));
assert.equal(str(await m.read(100)), 'hello\r\n', 'echo, CR shown as CR LF');
assert.equal(await readNow(s), 'hello\n', 'ICRNL: Enter arrives as newline');
assert.equal(await readNow(s), '<blocked>');
await m.write(enc('ab\x7fc'));
assert.equal(str(await m.read(100)), 'ab\b \bc', 'erase echoes backspace-space-backspace');
await m.write(enc('\r'));
await m.read(100);
assert.equal(await readNow(s), 'ac\n');
await m.write(enc('xyz\x15q\r'));                 // ^U kills the line
await m.read(100);
assert.equal(await readNow(s), 'q\n');
await m.write(enc('one two\x17x\r'));              // ^W erases a word
await m.read(100);
assert.equal(await readNow(s), 'one x\n');
await m.write(enc('\x03'));
assert.equal(str(await m.read(100)), '^C', 'INTR is echoed (no signals yet)');
await m.write(enc('ab\x04'));
assert.equal(await readNow(s), 'ab', '^D flushes a partial line');
await m.write(enc('\x04'));
assert.equal((await s.read(10)).length, 0, '^D on an empty line is end of file');
await m.write(enc('é\x7f\r'));
await m.read(100);
assert.equal(await readNow(s), '\n', 'erase removes a whole UTF-8 character');
await m.write(enc('0123456789\r'));
await m.read(100);
assert.equal(await readNow(s, 4), '0123', 'a short read leaves the rest of the line');
assert.equal(await readNow(s), '456789\n');

// output processing
await s.write(enc('a\nb'));
assert.equal(str(await m.read(100)), 'a\r\nb', 'ONLCR');
termios(s, () => view.setUint32(4, 0, true));      // oflag = 0
await s.write(enc('a\nb'));
assert.equal(str(await m.read(100)), 'a\nb', 'no OPOST: bytes as written');
termios(s, () => view.setUint32(4, C.OPOST | C.ONLCR, true));

// termios round trip, raw mode
termios(s);
assert.equal(view.getUint32(0, true) & C.ICRNL, C.ICRNL);
assert.equal(view.getUint32(12, true) & (C.ICANON | C.ECHO), C.ICANON | C.ECHO);
assert.equal(view.getUint8(17 + C.VINTR), 3);
assert.equal(view.getUint8(17 + C.VMIN), 1);
termios(s, () => { view.setUint32(12, view.getUint32(12, true) & ~(C.ICANON | C.ECHO | C.ISIG), true); });
await m.write(enc('x\x1b[A'));
assert.equal(await readNow(s), 'x\x1b[A', 'raw: bytes arrive at once, no echo');
assert.equal(m.poll() & C.POLLIN, 0, 'raw mode echoes nothing');
assert.equal(s.poll() & C.POLLIN, 0);
await m.write(enc('\r'));
assert.equal(await readNow(s), '\n', 'ICRNL still applies in raw mode');
termios(s, () => view.setUint32(0, view.getUint32(0, true) & ~C.ICRNL, true));
await m.write(enc('\r'));
assert.equal(await readNow(s), '\r', 'without ICRNL the CR stays');

// VMIN / VTIME
termios(s, () => view.setUint8(17 + C.VMIN, 3));
await m.write(enc('ab'));
assert.equal(await readNow(s), '<blocked>', 'VMIN 3: waits for three bytes');
await m.write(enc('cd'));
assert.equal(await readNow(s), 'abcd', 'VMIN 3: returns everything there is once there are three');
termios(s, () => view.setUint8(17 + C.VMIN, 0));
assert.equal((await s.read(10)).length, 0, 'VMIN 0 VTIME 0: returns at once');
termios(s, () => view.setUint8(17 + C.VTIME, 2));
const t0 = Date.now();
assert.equal((await s.read(10)).length, 0);
assert.ok(Date.now() - t0 >= 150, 'VMIN 0 VTIME 2: waits 0.2 s');
termios(s, () => { view.setUint8(17 + C.VMIN, 1); view.setUint8(17 + C.VTIME, 0); });

// window size, FIONREAD, flush
view.setUint16(0, 30, true); view.setUint16(2, 100, true); view.setUint16(4, 0, true); view.setUint16(6, 0, true);
assert.equal(m.ioctl(C.TIOCSWINSZ, view, 0), 0);
view.setBigUint64(0, 0n);
assert.equal(s.ioctl(C.TIOCGWINSZ, view, 0), 0);
assert.deepEqual([view.getUint16(0, true), view.getUint16(2, true)], [30, 100], 'rows, cols');
await m.write(enc('abc'));
s.ioctl(C.FIONREAD, view, 0);
assert.equal(view.getInt32(0, true), 3);
assert.equal(s.ioctl(C.TCFLSH, view, C.TCIFLUSH), 0);
assert.equal(await readNow(s), '<blocked>', 'TCIFLUSH drops pending input');
assert.equal(await errno(() => s.ioctl(0x1234, view, 0)), 'ENOTTY');
assert.equal(await errno(() => s.ioctl(C.TCGETS, view, 1000)), 'EFAULT');
assert.equal(await errno(() => devices.get('/dev/ptmx')().ioctl(C.TIOCGPTN, view, 1000)), 'EFAULT');

// blocking read wakes up on input
const pending = s.read(10);
setTimeout(() => m.write(enc('k')), 20);
assert.equal(str(await pending), 'k');

// hang-up: slave closes, then master closes
await s.write(enc('last'));
assert.equal(m.poll() & C.POLLHUP, 0, 'slave still open');
await s.release();
assert.ok(m.poll() & C.POLLHUP, 'slave closed: POLLHUP on the master');
assert.equal(str(await m.read(100)), 'last', 'remaining output can still be read');
assert.equal(await errno(() => m.read(100)), 'EIO', 'then EIO, like Linux');
m.release();
assert.equal(devices.has('/dev/pts/0'), false, 'pty 0 is gone once both ends are closed');

const m2 = devices.get('/dev/ptmx')();
m2.ioctl(C.TIOCGPTN, view, 0);
assert.equal(view.getUint32(0, true), 0, 'pty numbers are reused');
view.setInt32(0, 0, true);
m2.ioctl(C.TIOCSPTLCK, view, 0);
const s2 = devices.get('/dev/pts/0')();
m2.release();
assert.ok(s2.poll() & C.POLLHUP, 'master closed: POLLHUP on the slave');
assert.equal((await s2.read(10)).length, 0, 'master closed: end of file');
assert.equal(await errno(() => s2.write(enc('x'))), 'EIO');
console.log('test_pty ok');
