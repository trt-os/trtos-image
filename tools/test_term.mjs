// End-to-end test of /bin/trt-term without a browser. node tools/test_term.mjs (after tools/build.py)
// tools/wm_host.mjs plays the window manager; trt-term opens a real pty (the real kernel modules) and runs the real /bin/termdemo on it,
// so this checks the emulator (what termdemo writes), the keyboard (what trt-term writes back) and the pty between them.
// The window is 480 x 300 at unit 2: trt-term draws 6 x 8 pixel cells (text scale 1, 80 columns), 80 x 37, centred (grid at x 0, y 2).
// Set TRTOS_SHOTS=<dir> to save PNGs.
import assert from 'node:assert/strict';
import { createHost, EV, KEY } from './wm_host.mjs';

const host = await createHost();
const OY = 2, cellAt = (row, col) => [col * 6 + 2, OY + row * 8 + 3];     // a pixel well inside a cell (the 5x7 glyph is drawn from its top left)
const CARET = [240, 200, 60];

const t = await host.run('/bin/trt-term');
const { p, send, settle, configure, see, gone, pixel, png, key, type } = t;
const at = (row, col, rgb, what) => assert.deepEqual(pixel(...cellAt(row, col)), rgb, what);
const hasCaret = () => { for (let y = 0; y < 300; y++) for (let x = 0; x < 480; x++) { const c = pixel(x, y); if (c[0] === 240 && c[1] === 200 && c[2] === 60) return true; } return false; };

await configure(480, 300, 2, 1);
for (const text of ['what this terminal can do', 'window: 80 columns x 37 rows', 'cursor reported at row 20, column 1', 'Your name? ']) see(text);
png('start');

// styles (row 2) and colours: cells are 6 x 8 pixels, so a column and a row give a pixel
assert.deepEqual(pixel(17 * 6, OY + 2 * 8), [255, 255, 255], 'reverse: the cell is filled with the foreground colour');
assert.deepEqual(pixel(3 * 6, OY + 2 * 8), [12, 14, 22], 'a plain cell is the background');
assert.deepEqual(pixel(7 * 6, OY + 2 * 8 + 7), [255, 255, 255], 'underline: the row under the glyph');
at(6, 4, [205, 49, 49], 'SGR 41, red background');                       // row 6: 8 + 8 background boxes of 3 cells
at(6, 13, [36, 114, 200], 'SGR 44, blue background');
at(6, 24 + 4, [241, 76, 76], 'SGR 101, bright red background');
at(8, 1, [0, 0, 95], 'SGR 48;5;17: the colour cube');
at(11, 1, [8, 8, 8], 'SGR 48;5;232: the grey ramp');
at(12, 1, [255, 128, 0], 'SGR 48;2: 24-bit colour');
at(12, 3, [0, 128, 255], '24-bit colour, second box');

// cursor addressing: the box drawn with relative moves and a saved cursor, beside the text
see('A box drawn beside this line by moving the cursor.'); see('| moved   |'); see('+---------+');
const box = t.find('| moved   |'), top = t.find('+---------+');
assert.equal(box[0], top[0], 'the three box lines start in the same column');
assert.equal(box[1] - top[1], 8, 'one row apart');
assert.equal(box[0], 56 * 6, 'at column 57');

// line mode: the pty echoes and edits, the program gets the line
assert.ok(hasCaret(), 'the cursor is shown');
at(21, 11, CARET, 'the block is where the program left it');
await send(EV.FOCUS, 0); await settle();
assert.notDeepEqual(pixel(...cellAt(21, 11)), CARET, 'no focus: an outline, not a block');
assert.deepEqual(pixel(11 * 6, OY + 21 * 8), CARET, '... drawn around the cell');
await send(EV.FOCUS, 1); await settle();
await type('Annx'); await key(8); see('Your name? Ann');                   // Backspace is DEL: the tty erased the x
await type('\n'); see('Hello, Ann!');
png('line');

// raw mode: what the keyboard sends, as the program reports it
assert.equal(hasCaret(), false, 'the program hid the cursor (ESC [ ? 25 l)');
await key(KEY.UP); see('Up  bytes: 27 91 65');
await key(KEY.DOWN); see('Down  bytes: 27 91 66');
await key(KEY.RIGHT); see('Right  bytes: 27 91 67');
await key(KEY.LEFT); see('Left  bytes: 27 91 68');
await key(127); see('Delete  bytes: 27 91 51 126');
await key(8); see('Backspace  bytes: 127');
await key(13); see('Enter  bytes: 13');
await key(10); see('Enter  bytes: 13');
await key(9); see('Tab  bytes: 9');
await key(27); see('Escape  bytes: 27');
await type('x'); see('key  bytes: 120');
await type('\u00e9'); see('key  bytes: 195 169');                          // UTF-8 goes through whole
png('raw');
await type('q'); see('bye');
see('[process exited, status 0]');
assert.equal(hasCaret(), false, 'no cursor once the program is gone');
await key(65); gone('A  bytes');                                           // keys after that go nowhere
assert.ok(!p.exited, 'the window stays open');
png('exited');

// a smaller window: fewer columns and rows, and the pty's window size follows
const small = await host.run('/bin/trt-term');
await small.configure(300, 150, 2, 1);
small.see('window: 50 columns x 18 rows');
small.png('small');

// closing
await send(EV.CLOSE); await settle();
assert.ok(p.exited && p.status === 0, 'exits normally: ' + p.status);
console.log('term tests PASS');
process.exit(0);
