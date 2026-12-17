// Test-only /sbin/init used by tools/test_boot.py: exercises the file syscalls from a real process.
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
check('setuid', sc(SYS.setuid, 1000), 0);
check('denied', read('/persist'), -E.EACCES);
check('no escalate', sc(SYS.setuid, 0), -E.EPERM);
check('opfs denied', write('/mnt/opfs/x', 'x'), -E.EACCES);
if (second) {
  sc(SYS.fstatat, AT, str('/mnt/opfs/trtos_root.img'), buf, 0);
  check('compacted', new DataView(memory.buffer).getUint32(buf + 20, true) < 1 << 20, true);
}
say('trtos_test: PASS ' + (second ? 'second' : 'first'));
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
