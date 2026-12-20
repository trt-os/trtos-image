// Unit and crash tests for trtosfs. node tools/test_fs.mjs
import assert from 'node:assert/strict';
import { trtosfs, memDisk } from './fs_lib.mjs';
const root = { uid: 0, gid: 0 }, user = { uid: 1000, gid: 1000 };
const enc = s => new TextEncoder().encode(s), dec = b => new TextDecoder().decode(b);
const throws = (code, fn) => assert.throws(fn, e => e.trtos_errno === code, code);
const disk = memDisk(), fs = trtosfs.format(disk, ['/mnt/m']);
const put = (p, s, mode = 0o644) => { const { handle } = fs.open(root, p, 0o1101, mode); fs.write(root, handle, 0, enc(s)); fs.release(root, handle); };
const cat = (f, p) => { const { handle } = f.open(root, p, 0, 0); const s = dec(f.read(root, handle, 0, 1e6)); f.release(root, handle); return s; };

fs.mkdir(root, '/d', 0o755);
put('/d/a', 'hello');
fs.symlink(root, 'a', '/d/rel');
fs.symlink(root, '/d', '/abs');
assert.equal(cat(fs, '/abs/rel'), 'hello');
assert.equal(fs.readlink(root, '/abs'), '/d');
fs.symlink(root, '/loop', '/loop');
throws('ELOOP', () => fs.stat(root, '/loop', true));
fs.link(root, '/d/a', '/d/hard');
assert.equal(fs.stat(root, '/d/a').nlink, 2);
throws('EPERM', () => fs.link(root, '/d', '/d2'));

// permissions
put('/secret', 'x', 0o600);
throws('EACCES', () => fs.open(user, '/secret', 0, 0));
throws('EACCES', () => fs.mkdir(user, '/nope', 0o755));
throws('EPERM', () => fs.chmod(user, '/secret', 0o777));
throws('EACCES', () => fs.exec(root, '/secret'));
fs.mkdir(root, '/tmp', 0o1777);
put('/tmp/rootfile', 'r');
throws('EPERM', () => fs.unlink(user, '/tmp/rootfile'));

// unlink while open
const h = fs.open(root, '/secret', 2, 0).handle;
fs.unlink(root, '/secret');
throws('ENOENT', () => fs.stat(root, '/secret'));
assert.equal(dec(fs.read(root, h, 0, 9)), 'x');
fs.release(root, h);

// rename, sparse files, truncate
fs.mkdir(root, '/d/sub', 0o755);
throws('EINVAL', () => fs.rename(root, '/d', '/d/sub/x'));
throws('ENOTEMPTY', () => fs.unlink(root, '/d', true));
put('/old', 'old');
put('/new', 'new');
fs.rename(root, '/new', '/old');
assert.equal(cat(fs, '/old'), 'new');
const s = fs.open(root, '/sparse', 0o102, 0o644).handle;
fs.write(root, s, 9000, enc('end'));
assert.equal(fs.stat(root, '/sparse').size, 9003);
fs.ftruncate(root, s, 1);
fs.ftruncate(root, s, 9003);
assert.ok(fs.read(root, s, 0, 9003).every(x => x === 0));
fs.release(root, s);

// mounts
fs.mkdir(root, '/mnt', 0o755);
fs.mkdir(root, '/mnt/m', 0o755);
assert.deepEqual(fs.stat(root, '/mnt/m/x/../y', true), { redirect: '/mnt/m/y' });
throws('EBUSY', () => fs.rename(root, '/mnt', '/m2'));

// remount and compaction keep everything
const snapshot = f => ['/d/a', '/d/hard', '/abs/rel', '/old'].map(p => cat(f, p)).join() + JSON.stringify(f.stat(root, '/d/a'));
const want = snapshot(fs);
assert.equal(snapshot(trtosfs.mount(memDisk(disk.bytes()))), want);
const small = memDisk();
fs.compact(small);
assert.equal(snapshot(trtosfs.mount(memDisk(small.bytes()))), want);

// crash: cut the image at every length inside the last transaction; it is all or nothing
const before = disk.size();
put('/d/a', 'replaced');
const full = disk.bytes();
const fresh = trtosfs.mount(memDisk(full.slice(0, before)));
assert.equal(cat(fresh, '/d/a'), 'hello');
let prev = before;
for (let n = before; n <= full.length; n++) {
  const d = memDisk(full.slice(0, n)), f = trtosfs.mount(d);
  assert.ok(['hello', '', 'replaced'].includes(cat(f, '/d/a')));   // truncate and write are two transactions
  assert.ok(d.size() <= n && d.size() >= prev);
  prev = d.size();
}
assert.equal(prev, full.length);

// full disk leaves the filesystem unchanged
const tiny = memDisk(disk.bytes()), t = trtosfs.mount(tiny), limit = tiny.size();
const write = tiny.write;
tiny.write = (b, at) => at + b.length > limit ? 0 : write(b, at);
throws('ENOSPC', () => t.mkdir(root, '/more', 0o755));
assert.equal(tiny.size(), limit);
console.log('fs tests PASS');
