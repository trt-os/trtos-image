// mkimage.mjs <out.img> <init file>: builds the root image from build/ output.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { trtosfs, memDisk } from './fs_lib.mjs';
const [out, init] = process.argv.slice(2);
const at = p => new URL('../' + p, import.meta.url);
const disk = memDisk(), fs = trtosfs.format(disk), root = { uid: 0, gid: 0 };
const dirs = ['/bin', '/sbin', '/lib', '/lib/trtos', '/lib/trtos/modules', '/dev', '/boot', '/mnt', '/mnt/opfs', '/etc'];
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
for (const f of readdirSync(at('rootfs/image/lib/trtos/modules')))
  put('/lib/trtos/modules/' + f, readFileSync(at('rootfs/image/lib/trtos/modules/' + f)), 0o755);
put('/sbin/init', readFileSync(init), 0o755);
for (const prog of ['trtos_hello', 'trtos_wm']) put('/bin/' + prog, readFileSync(at('build/' + prog)), 0o755);
writeFileSync(out, disk.bytes());
