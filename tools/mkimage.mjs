// mkimage.mjs <out.img> <init file> [extra program...]: builds the root image from build/ output and the pinned kernel repo. Extra programs are
// files in build/ that go in /bin as well.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { trtosfs, memDisk } from './fs_lib.mjs';
const [out, init, ...extra] = process.argv.slice(2);
const at = p => new URL('../' + p, import.meta.url);
const kernel = p => at('repos/trtos-kernel/rootfs/image/' + p);
const disk = memDisk(), fs = trtosfs.format(disk), root = { uid: 0, gid: 0 };
const dirs = ['/bin', '/sbin', '/lib', '/lib/trtos', '/lib/trtos/modules', '/dev', '/dev/pts', '/boot', '/mnt', '/mnt/opfs', '/etc'];
for (const d of dirs) fs.mkdir(root, d, 0o755);
fs.mkdir(root, '/tmp', 0o1777);
fs.mkdir(root, '/root', 0o700);
function put(path, data, mode) {
  const { handle } = fs.open(root, path, 0o101, mode);
  fs.write(root, handle, 0, data, false);
  fs.release(root, handle);
}
// placeholders so lookups can reach the device mounts
put('/dev/console', new Uint8Array(0), 0o600);
put('/dev/fb0', new Uint8Array(0), 0o600);
put('/dev/input0', new Uint8Array(0), 0o600);
put('/dev/ptmx', new Uint8Array(0), 0o600);
for (const f of readdirSync(kernel('lib/trtos/modules')))
  put('/lib/trtos/modules/' + f, readFileSync(kernel('lib/trtos/modules/' + f)), 0o755);
put('/lib/trtos/ld.js', readFileSync(kernel('lib/trtos/ld.js')), 0o755);
for (const lib of ['trtos_gfx', 'trtos_trtui']) put('/lib/lib' + lib + '.so', readFileSync(at('build/lib' + lib + '.so')), 0o755);
put('/sbin/init', readFileSync(init), 0o755);
for (const prog of ['trtos_hello', 'trtos_wm', 'trtos_panel', 'trtos_menu', 'calc_gui', 'trt-browse', 'trt-edit', 'trt-term', 'termdemo', 'trtui-demo', ...extra]) put('/bin/' + prog, readFileSync(at('build/' + prog)), 0o755);
writeFileSync(out, disk.bytes());
