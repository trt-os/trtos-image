#!/usr/bin/env python3
"""Builds dist/trtos_boot.tar (flat) and dist/trtos_rootfs.tar. Needs clang, wasm-ld and node."""
import io, pathlib, subprocess, sys, tarfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
BUILD, DIST = ROOT / "build", ROOT / "dist"

subprocess.run([sys.executable, str(ROOT / "tools/gen_abi.py")], check=True)
DIST.mkdir(exist_ok=True)
for prog in ("trtos_hello", "trtos_wm"):
    subprocess.run(["clang", "--target=wasm32", "-O2", "-nostdlib", "-matomics", "-mbulk-memory", "-Wall",
                    "-I", str(BUILD), "-Wl,--no-entry", "-Wl,--import-memory", "-Wl,--shared-memory",
                    "-Wl,--max-memory=16777216", "-o", str(BUILD / prog), str(ROOT / "user" / (prog + ".c"))], check=True)

def make(name, files):
    with tarfile.open(DIST / name, "w", format=tarfile.USTAR_FORMAT) as tar:
        for arcname, path in sorted(files.items()):
            data = path.read_bytes()
            info = tarfile.TarInfo(arcname)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))

# boot tar: file name without .js = IDB key
make("trtos_boot.tar", {p.stem: p for p in (ROOT / "boot").glob("*.js")})
boot = {p.relative_to(ROOT / "rootfs").as_posix(): p for p in (ROOT / "rootfs/boot").rglob("*.js")}
boot["boot/trtos_core/trtos_abi.js"] = BUILD / "trtos_abi.js"

def rootfs(name, init):
    subprocess.run(["node", str(ROOT / "tools/mkimage.mjs"), str(BUILD / "trtos_root.img"), str(init)], check=True)
    make(name, {**boot, "trtos_root.img": BUILD / "trtos_root.img"})

rootfs("trtos_rootfs.tar", ROOT / "rootfs/image/sbin/init")
rootfs("trtos_test_rootfs.tar", ROOT / "tools/test_init.js")     # for test_boot.py
print("built dist/trtos_boot.tar and dist/trtos_rootfs.tar")
