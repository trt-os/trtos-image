// End-to-end test of /bin/trt-browse without a browser. node tools/test_browse.mjs (after tools/build.py)
// tools/wm_host.mjs runs the real kernel modules and plays the window manager; this file is the scenario: it sets up some files, then
// clicks and types in the window and checks what is on screen and in the two file systems. Set TRTOS_SHOTS=<dir> to save PNGs.
import assert from 'node:assert/strict';
import { createHost, root, EV, KEY } from './wm_host.mjs';

const host = await createHost();
const { image, mount, put, cat, names, has } = host;
image.mkdir(root, '/tmp/d1', 0o755);
put(image, '/tmp/d1/inner.txt', 'inside');
image.mkdir(root, '/tmp/d1/deep', 0o755);
put(image, '/tmp/d1/deep/x', 'x');
put(image, '/tmp/f1.txt', 'hello');
image.symlink(root, '/tmp/d1', '/tmp/linkdir');
put(mount, '/m.txt', 'on the mount');


const { p, send, settle, configure, find, see, gone, png, click, key } = await host.run('/bin/trt-browse');

// ---- the scenario ----
await configure(480, 300, 2);
png('start');
for (const t of ['..', 'NEW', 'DEL', 'COPY', 'CUT', 'PASTE', 'bin/', 'etc/', 'sbin/', '9 ITEMS']) see(t);   // the toolbar, folders first, the count
see('lib/'); see('dev/');
see('/');                                                           // the path
gone('tmp/');                                                       // the ninth entry does not fit: scroll
await click('V'); see('tmp/');

await click('tmp/');                                                // select a folder: its type and permissions
see('FOLDER RWXRWXRWX');
await click('tmp/');                                                // click again: go in
see('/tmp'); see('d1/'); see('f1.txt'); see('linkdir@'); see('5 B');
png('tmp');
assert.ok(find('d1/')[1] < find('f1.txt')[1] && find('linkdir@')[1] < find('f1.txt')[1], 'folders (and links to them) first');

await click('f1.txt');                                              // a file: type, size and permissions
see('FILE 5 BYTES RW-R--R--');
await click('COPY'); see('COPIED f1.txt');
await click('PASTE'); see('f1.txt-copy');                           // same folder: another name
assert.equal(cat(image, '/tmp/f1.txt-copy'), 'hello');
await click('PASTE'); see('f1.txt-copy2');
assert.equal(cat(image, '/tmp/f1.txt-copy2'), 'hello');
png('copied');

await click('d1/'); await click('COPY');                            // copy a folder with everything in it
await click('PASTE'); see('d1-copy/');
assert.equal(cat(image, '/tmp/d1-copy/deep/x'), 'x');
assert.equal(cat(image, '/tmp/d1-copy/inner.txt'), 'inside');
await click('d1/'); await click('COPY'); await click('d1/');        // into d1 (select, then click the selected folder) ...
see('/tmp/d1'); await click('PASTE');                               // ... a folder cannot go into itself
see('CANNOT PASTE A FOLDER INTO ITSELF');
assert.ok(!has(image, '/tmp/d1/d1-copy'));
await click('..'); see('/tmp');                                     // the parent folder
see('d1/');

await click('d1-copy/'); await click('DEL');                        // deleting needs two clicks
see('DEL AGAIN: DELETE ALL IN d1-copy');
assert.ok(has(image, '/tmp/d1-copy/inner.txt'), 'one click on DEL deletes nothing');
await click('COPY');                                                // anything else cancels
assert.ok(has(image, '/tmp/d1-copy'));
await click('DEL'); await click('DEL');                             // the selection is still d1-copy
assert.ok(!has(image, '/tmp/d1-copy'), 'folder and its contents are gone');
see('DELETED d1-copy'); gone('d1-copy/');
png('deleted');

// moving to another mount is a copy and a delete
await click('d1/'); await click('CUT'); see('CUT d1');
await click('..'); see('/'); await click('mnt/'); await click('mnt/');
see('/mnt'); await click('opfs/'); await click('opfs/');
see('/mnt/opfs'); see('m.txt'); see('12 B');
await click('PASTE'); see('d1/');
assert.equal(cat(mount, '/d1/deep/x'), 'x');
assert.ok(!has(image, '/tmp/d1'), 'the original is gone');
assert.ok(has(image, '/tmp/linkdir'), 'the link is still there (now dangling)');
png('moved');

await click('NEW'); see('newdir/'); assert.ok(has(mount, '/newdir'));
await click('NEW'); see('newdir2/'); assert.ok(has(mount, '/newdir2'));
await key(KEY.DOWN); await key(KEY.DOWN);                           // the keyboard: selection, delete, parent folder
await key(KEY.UP);
await key(127); see('DEL AGAIN: DELETE ALL IN newdir2');
await key(KEY.DOWN);                                                // moving cancels it
assert.deepEqual(names(mount, '/'), ['d1', 'm.txt', 'newdir', 'newdir2']);
await key(KEY.UP); await key(KEY.UP); await key(127); await key(127);
assert.equal(names(mount, '/').length, 3, 'Delete twice deletes');
await key(8); see('/mnt');                                          // Backspace: parent
await key(KEY.RIGHT); see('/mnt/opfs');                             // Right: into the selected folder (opfs, selected on the way back)
png('keys');

await configure(300, 150, 2, 1);                                    // a smaller window: unit 1 so the toolbar fits, fewer rows
see('/mnt/opfs'); see('PASTE');
png('small');
await configure(480, 300, 2);

// many entries: scrolling
for (let i = 0; i < 40; i++) put(mount, `/f${String(i).padStart(2, '0')}`, 'x'.repeat(i * 100));
await click('..'); await click('opfs/'); see('/mnt/opfs');            // (going up selects the folder we came from, so one click goes back in)
see('f00'); gone('f39');
for (let i = 0; i < 6; i++) await click('V');
see('f39'); gone('f00'); see('3 K');
png('scrolled');

// errors are reported, not fatal
await click('..'); await click('..'); await click('dev/'); await click('dev/'); await click('console');
await click('DEL'); await click('DEL');
png('error');
see('DELETE: NOT PERMITTED console');
assert.ok(has(image, '/dev/console'));

await send(EV.CLOSE); await settle();
assert.ok(p.exited && p.status === 0, 'exits normally on close: ' + p.status);
console.log('browse tests PASS');
process.exit(0);
