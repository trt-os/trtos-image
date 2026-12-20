// Test-only /sbin/init used by tools/test_boot.py: exercises file, pipe, poll and spawn syscalls from a real process.
const { syscall: sc, str, alloc, memory, abi: { SYS, E, C } } = trtos_proc;
const AT = C.AT_FDCWD, buf = alloc(8192);
const say = s => sc(SYS.write, 1, str(s), new TextEncoder().encode(s).length);
const check = (what, got, want) => { if (got !== want) { say('FAIL ' + what + ': ' + got + ' != ' + want); throw Error(what); } };
const open = (p, flags, mode = 0o644) => sc(SYS.openat, AT, str(p), flags, mode);
const text = n => new TextDecoder().decode(new Uint8Array(memory.buffer).slice(buf, buf + n));
const read = p => { const fd = open(p, 0); if (fd < 0) return fd; const n = sc(SYS.read, fd, buf, 4096); sc(SYS.close, fd); return text(n); };
const write = (p, s) => { const fd = open(p, C.O_WRONLY | C.O_CREAT | C.O_TRUNC); if (fd < 0) return fd;
  const n = sc(SYS.write, fd, str(s), s.length); sc(SYS.close, fd); return n; };
const names = p => {
  const fd = open(p, C.O_DIRECTORY), out = [], v = new DataView(memory.buffer);
  for (let n; (n = sc(SYS.getdents64, fd, buf, 4096)) > 0;)
    for (let o = 0; o < n; o += v.getUint16(buf + o + 16, true)) {
      let s = buf + o + 19, t = '';
      for (let c; (c = new Uint8Array(memory.buffer)[s++]);) t += String.fromCharCode(c);
      out.push(t);
    }
  sc(SYS.close, fd);
  return out;
};

const view = () => new DataView(memory.buffer);
const pipe = () => { const p = alloc(8); check('pipe2', sc(SYS.pipe2, p, 0), 0); return [view().getInt32(p, true), view().getInt32(p + 4, true)]; };
const poll = (fd, events, ms) => {          // -> [count, revents]
  const p = alloc(8);
  view().setInt32(p, fd, true); view().setInt16(p + 4, events, true); view().setInt16(p + 6, 0, true);
  return [sc(SYS.trtos_poll, p, 1, ms), view().getInt16(p + 6, true)];
};
const msg = (...words) => { const p = alloc(16); words.forEach((w, i) => view().setUint32(p + i * 4, w, true)); return p; };
const status = () => { const p = alloc(4); return [sc(SYS.wait4, -1, p, 0, 0), view().getInt32(p, true)]; };

const second = read('/persist') === 'kept';
if (!second) {
  check('write', write('/persist', 'kept'), 4);
  check('mkdir', sc(SYS.mkdirat, AT, str('/tmp/d'), 0o755), 0);
  check('symlink', sc(SYS.symlinkat, str('/persist'), AT, str('/tmp/d/l')), 0);
  check('follow', read('/tmp/d/l'), 'kept');
  check('readlink', sc(SYS.readlinkat, AT, str('/tmp/d/l'), buf, 100), 8);
  check('lstat', sc(SYS.fstatat, AT, str('/tmp/d/l'), buf, C.AT_SYMLINK_NOFOLLOW), 0);
  check('is link', new DataView(memory.buffer).getUint32(buf + 4, true) & 0o170000, 0o120000);
  check('rename', sc(SYS.renameat2, AT, str('/tmp/d/l'), AT, str('/tmp/d/m'), 0), 0);
  check('readdir', names('/tmp/d').join(), '.,..,m');
  check('chmod', sc(SYS.fchmodat, AT, str('/persist'), 0o600), 0);
  // plain OPFS mounts
  check('opfs write', write('/mnt/opfs/trtos_test.txt', 'plain'), 5);
  check('opfs read', read('/mnt/opfs/trtos_test.txt'), 'plain');
  check('boot visible', names('/boot').includes('trtos_kernel.js'), true);
  check('mount list', names('/mnt/opfs').includes('trtos_root.img'), true);
  check('dotdot out of mount', read('/mnt/opfs/../../persist'), 'kept');
  check('image locked', write('/mnt/opfs/trtos_root.img', 'x'), -E.EBUSY);
  check('no links on opfs', sc(SYS.symlinkat, str('a'), AT, str('/mnt/opfs/l')), -E.EXDEV);
  // enough dead data that the next boot compacts the image
  const big = alloc(4096);
  const fd = open('/tmp/big', C.O_WRONLY | C.O_CREAT);
  for (let i = 0; i < 600; i++) { sc(SYS.lseek, fd, 0, 0); check('big', sc(SYS.write, fd, big, 4096), 4096); }
  sc(SYS.close, fd);
}

// pipes and poll
{
  const [r, w] = pipe();
  check('empty pipe', poll(r, C.POLLIN, 0).join(), '0,0');
  check('empty pipe timeout', poll(r, C.POLLIN, 30).join(), '0,0');
  check('writable', poll(w, C.POLLOUT, 0).join(), '1,' + C.POLLOUT);
  check('pipe write', sc(SYS.write, w, str('abc'), 3), 3);
  check('readable', poll(r, C.POLLIN, 0).join(), '1,' + C.POLLIN);
  check('pipe read', sc(SYS.read, r, buf, 100), 3);
  check('pipe data', text(3), 'abc');
  sc(SYS.write, w, str('x'), 1);
  sc(SYS.close, w, 0, 0);
  check('hangup with data', poll(r, C.POLLIN, 0).join(), '1,' + (C.POLLIN | C.POLLHUP));
  check('drain', sc(SYS.read, r, buf, 100), 1);
  check('end of file', sc(SYS.read, r, buf, 100), 0);
  sc(SYS.fstat, r, buf, 0);
  check('pipe is a fifo', view().getUint32(buf + 4, true) & 0o170000, 0o010000);
  check('closed fd', sc(SYS.read, w, buf, 1), -E.EBADF);
  sc(SYS.close, r, 0, 0);
  const [r3, w3] = pipe();
  check('read on write end', sc(SYS.read, w3, buf, 1), -E.EBADF);
  check('write on read end', sc(SYS.write, r3, str('x'), 1), -E.EBADF);
  sc(SYS.close, r3, 0, 0);
  sc(SYS.close, w3, 0, 0);
  const [r2, w2] = pipe();
  sc(SYS.close, r2, 0, 0);
  check('no reader', sc(SYS.write, w2, str('x'), 1), -E.EPIPE);
  check('no reader poll', poll(w2, C.POLLOUT, 0).join(), '1,' + C.POLLERR);
  sc(SYS.close, w2, 0, 0);
  check('bad pipe flags', sc(SYS.pipe2, alloc(8), 1), -E.EINVAL);
  check('poll bad fd', poll(99, C.POLLIN, 0).join(), '1,' + C.POLLNVAL);
}
// spawn: the child gets only the fds we give it. trtos_hello is a window client made with trtos_trtui: it waits for a
// configure event on fd 0, sends the rows that changed on fd 1, and exits on a close event. It is run twice: dynamically
// linked (libraries from /lib, loaded by /lib/trtos/ld.js) and as the self-contained static build.
const request = (fd, W) => {          // the next PIXELS request, made for a window W wide -> { row, rows, data }
  check('request header', sc(SYS.read, fd, buf, 16), 16);
  const [type, row, rows, width] = [0, 1, 2, 3].map(i => view().getUint32(buf + i * 4, true));
  check('request type', type, 1);
  check('request width', width, W);
  const data = new Uint8Array(rows * W * 4);
  for (let got = 0, n; got < data.length; got += n) {
    check('request payload', (n = sc(SYS.read, fd, buf, Math.min(data.length - got, 4096))) > 0, true);
    data.set(new Uint8Array(memory.buffer, buf, n), got);
  }
  return { row, rows, data };
};
const find = (data, W, r, g, b) => {  // first pixel of a colour -> [x, y] (y relative to the request), or null
  for (let i = 0; i < data.length; i += 4) if (data[i] === r && data[i + 1] === g && data[i + 2] === b) return [(i / 4) % W, Math.floor(i / 4 / W)];
  return null;
};
for (const hello of ['/bin/trtos_hello', '/bin/trtos_hello_static']) {
  const lone = sc(SYS.trtos_spawn, str(hello), -1, -1, -1);
  check(hello + ' without stdio', lone > 0, true);
  check(hello + ' without fds exits 1', status().join(), lone + ',' + (1 << 8));
  const [down_r, down_w] = pipe(), [up_r, up_w] = pipe();
  const pid = sc(SYS.trtos_spawn, str(hello), down_r, up_w, 2);
  check(hello + ' spawn', pid > 0, true);
  sc(SYS.close, down_r, 0, 0);
  sc(SYS.close, up_w, 0, 0);
  check('child still running', sc(SYS.wait4, -1, 0, C.WNOHANG, 0), 0);
  let W = 120, H = 80;
  check('configure', sc(SYS.write, down_w, msg(1, W, H, 0), 16), 16);
  check('focus', sc(SYS.write, down_w, msg(7, 1, 0, 0), 16), 16);
  const first = request(up_r, W);
  check('first frame is the whole window', first.row + ',' + first.rows, '0,' + H);
  const button = find(first.data, W, 70, 110, 190);
  check('button drawn', button !== null, true);
  check('focus ring drawn', find(first.data, W, 240, 200, 60) !== null, true);
  const [bx, by] = button;
  check('motion', sc(SYS.write, down_w, msg(5, bx + 1, by + 1, 0), 16), 16);
  const hover = request(up_r, W);
  check('hover repaints part of the window', hover.rows < H, true);
  check('hover colour', find(hover.data, W, 100, 140, 220) !== null, true);
  check('press', sc(SYS.write, down_w, msg(3, bx + 1, by + 1, 0x100), 16), 16);
  check('pressed colour', find(request(up_r, W).data, W, 40, 70, 140) !== null, true);
  check('release', sc(SYS.write, down_w, msg(3, bx + 1, by + 1, 0), 16), 16);
  const clicked = request(up_r, W);                    // the click changed a label: everything is laid out and sent again
  check('click sends the whole window', clicked.row + ',' + clicked.rows, '0,' + H);
  W = 140; H = 90;                                     // the user resizes the window: a new configure, and the whole window again
  check('resize', sc(SYS.write, down_w, msg(1, W, H, 0), 16), 16);
  const resized = request(up_r, W);
  check('resize sends the whole window', resized.row + ',' + resized.rows, '0,' + H);
  check('button after resize (still hovered)', find(resized.data, W, 100, 140, 220) !== null, true);
  check('focus lost', sc(SYS.write, down_w, msg(7, 0, 0, 0), 16), 16);
  check('ring removed', find(request(up_r, W).data, W, 240, 200, 60), null);
  check('close', sc(SYS.write, down_w, msg(2, 0, 0, 0), 16), 16);
  check('wait for child', status().join(), pid + ',0');
  check('end of requests', sc(SYS.read, up_r, buf, 48), 0);    // the client's end closed when it exited
  check('no children left', sc(SYS.wait4, -1, 0, C.WNOHANG, 0), -E.ECHILD);
  sc(SYS.close, up_r, 0, 0);
  sc(SYS.close, down_w, 0, 0);
}
{
  check('bad wait option', sc(SYS.wait4, -1, 0, 2, 0), -E.EINVAL);
check('input device', sc(SYS.close, open('/dev/input0', 0), 0, 0), 0);
}
check('setuid', sc(SYS.setuid, 1000), 0);
check('input denied', open('/dev/input0', 0), -E.EACCES);
check('denied', read('/persist'), -E.EACCES);
check('no escalate', sc(SYS.setuid, 0), -E.EPERM);
check('opfs denied', write('/mnt/opfs/x', 'x'), -E.EACCES);
if (second) {
  sc(SYS.fstatat, AT, str('/mnt/opfs/trtos_root.img'), buf, 0);
  check('compacted', new DataView(memory.buffer).getUint32(buf + 20, true) < 1 << 20, true);
}
say('trtos_test: PASS ' + (second ? 'second' : 'first'));
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
