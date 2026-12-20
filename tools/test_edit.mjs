// End-to-end test of /bin/trt-edit without a browser. node tools/test_edit.mjs (after tools/build.py)
// tools/wm_host.mjs runs the real kernel modules and plays the window manager; this file types and clicks in the editor and checks
// what is on screen and what ends up in the file system. Set TRTOS_SHOTS=<dir> to save PNGs.
import assert from 'node:assert/strict';
import { createHost, EV, KEY } from './wm_host.mjs';

const host = await createHost();
const { image, put, cat } = host;
put(image, '/tmp/hello.txt', 'Hello\nworld\n');
put(image, '/tmp/long.txt', Array.from({ length: 60 }, (_, i) => 'line ' + String(i).padStart(2, '0')).join('\n') + '\n');
put(image, '/tmp/tab.txt', 'a\tb\n');
put(image, '/tmp/utf.txt', Buffer.from('h\u00e9llo'));
put(image, '/tmp/bin.dat', Buffer.from([65, 0, 66]));
const { p, send, settle, configure, find, see, gone, png, click, clickAt, key, type } = await host.run('/bin/trt-edit');
const FIELD = [260, 10], PGUP = [200, 10], PGDN = [230, 10];         // the path field and the ^ and V buttons at 480x300, unit 2

await configure(480, 300, 2);
for (const t of ['NEW', 'OPEN', 'SAVE', 'Ln 1, Col 1   0 bytes']) see(t);
png('start');

// typing, auto-indent, moving
await type('hi there\n  indented\nx');
see('hi there'); see('  indented'); see('Ln 3, Col 4   23 bytes   modified');   // the new line kept the two spaces
await key(KEY.UP); see('Ln 2, Col 4');                              // Up aims for the column it came from
await key(KEY.UP); see('Ln 1, Col 4');
await key(8); see('here'); see('Ln 1, Col 3');                      // Backspace (the character under the cursor is drawn dark)
await key(127); see('ere'); see('hi');                              // Delete
await key(KEY.DOWN); await key(KEY.DOWN); see('Ln 3, Col 3');
png('typed');

// saving needs a path; the field takes the keyboard when clicked
await click('SAVE'); see('Type a path first');
await type('/tmp/out.txt');                                         // the field has the keyboard now
see('/tmp/out.txt');
await click('SAVE'); see('Saved 21 bytes');
assert.equal(cat(image, '/tmp/out.txt'), 'hihere\n  indented\n  x');
await key(KEY.RIGHT); see('Ln 3, Col 4   21 bytes'); gone('modified');   // the message goes with the next key

// unsaved changes are not thrown away by one click
await type('Z'); see('modified');
await click('NEW'); see('Unsaved changes: click NEW again');
assert.equal(cat(image, '/tmp/out.txt'), 'hihere\n  indented\n  x', 'nothing was saved or lost');
await key(KEY.LEFT); see('Ln 3, Col 4');                            // any other key cancels the question ...
await click('NEW'); see('Unsaved changes: click NEW again');        // ... so it asks again
await click('NEW'); see('New file'); gone('hihere');

// opening: the path field, a missing file, a file with a zero byte, a folder
await clickAt(...FIELD); await type('/tmp/hello.txt');
await click('OPEN'); see('Opened 12 bytes'); see('world'); see('ello');   // the H under the cursor is dark
await type('Q'); see('modified');
await click('OPEN'); see('Unsaved changes: click OPEN again');
await click('NEW'); await click('NEW');
await clickAt(...FIELD); await type('/tmp/nothing'); await click('OPEN'); see('No such file (SAVE creates it)');
await clickAt(...FIELD); await key(8); await key(8); await key(8); await key(8); await key(8); await key(8); await key(8);
await type('bin.dat'); see('/tmp/bin.dat'); await click('OPEN'); see('Not a text file');
await clickAt(...FIELD); for (let i = 0; i < 7; i++) await key(8);
await key(8); await type('/'); await click('OPEN'); see('Open: ');   // a folder cannot be read as text
png('errors');

// clicking in the text puts the cursor there
await clickAt(...FIELD); for (let i = 0; i < 12; i++) await key(8);
await type('/tmp/hello.txt'); await click('OPEN');
const w = find('world');
await clickAt(w[0] + 2 * 12 + 1, w[1] + 2); see('Ln 2, Col 3');    // on the third letter of the second line
await clickAt(5, 270); see('Ln 3, Col 1');                          // below the text: the end
await clickAt(4, 40); see('Ln 1, Col 1');

// scrolling follows the cursor, and the buttons move a page
await clickAt(...FIELD); for (let i = 0; i < 20; i++) await key(8);
await type('/tmp/long.txt'); await click('OPEN'); see('Opened 480 bytes'); see('line 01'); gone('line 20');
for (let i = 0; i < 25; i++) await key(KEY.DOWN);
see('Ln 26, Col 1'); see('line 24'); gone('line 00');
png('scrolled');
await clickAt(...PGDN); see('Ln 38, Col 1');
await clickAt(...PGUP); await clickAt(...PGUP); see('Ln 14, Col 1');

// tabs, and UTF-8 kept whole
await clickAt(...FIELD); for (let i = 0; i < 20; i++) await key(8);
await type('/tmp/tab.txt'); await click('OPEN'); see('   b');       // a tab goes to the next multiple of 4 (the a under the cursor is dark)
await clickAt(...FIELD); for (let i = 0; i < 20; i++) await key(8);
await type('/tmp/utf.txt'); await click('OPEN'); see('Opened 6 bytes');
await key(KEY.RIGHT); await key(KEY.RIGHT); see('Ln 1, Col 3');    // h and the two-byte letter are two characters
await key(8); see('Ln 1, Col 2'); see('Ln 1, Col 2   4 bytes   modified');   // one Backspace removed both bytes
await type('\u00e9\u20ac'); see('Ln 1, Col 4   9 bytes');          // typing non-ASCII inserts UTF-8
await clickAt(...FIELD); for (let i = 0; i < 20; i++) await key(8);
await type('/tmp/utf2.txt'); await click('SAVE');
assert.equal(cat(image, '/tmp/utf2.txt'), 'h\u00e9\u20ac' + 'llo');

// saving into a folder that does not exist is reported
await clickAt(...FIELD); for (let i = 0; i < 20; i++) await key(8);
await type('/nope/x'); await click('SAVE'); see('Save: folder not found');

// a smaller window: smaller text so the toolbar still fits
await configure(300, 150, 2, 1);
see('NEW'); see('Save: folder not found'); see('/nope/x');
png('small');
await configure(480, 300, 2);

// closing: a second close event is needed when there are unsaved changes
await type('!'); await send(EV.CLOSE); await settle(); see('Unsaved changes: close again');
assert.ok(!p.exited);
await send(EV.CLOSE); await settle();
assert.ok(p.exited && p.status === 0, 'exits normally: ' + p.status);
console.log('edit tests PASS');
process.exit(0);
