// Loads trtosfs.js in Node, with an in-memory disk.
import { readFileSync } from 'node:fs';
export const trtosfs = new Function(readFileSync(new URL('../repos/trtos-kernel/rootfs/boot/trtos_core/trtosfs.js', import.meta.url), 'utf8'))();
export function memDisk(initial = new Uint8Array(0)) {
  let buf = Uint8Array.from(initial);
  return {
    size: () => buf.length,
    read: (b, at) => { const s = buf.subarray(at, at + b.length); b.set(s); return s.length; },
    write: (b, at) => {
      if (at + b.length > buf.length) { const n = new Uint8Array(at + b.length); n.set(buf); buf = n; }
      buf.set(b, at);
      return b.length;
    },
    truncate: n => { buf = buf.slice(0, n); },
    flush() {},
    bytes: () => buf,
  };
}
