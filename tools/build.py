#!/usr/bin/env python3
"""Builds dist/trtos_boot.tar (flat) and dist/trtos_rootfs.tar. Needs clang and wasm-ld."""
import io, pathlib, subprocess, sys, tarfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
BUILD, DIST = ROOT / "build", ROOT / "dist"

subprocess.run([sys.executable, str(ROOT / "tools/gen_abi.py")], check=True)
DIST.mkdir(exist_ok=True)
subprocess.run(["clang", "--target=wasm32", "-O2", "-nostdlib", "-matomics", "-mbulk-memory", "-Wall",
                "-I", str(BUILD), "-Wl,--no-entry", "-Wl,--import-memory", "-Wl,--shared-memory",
                "-Wl,--max-memory=16777216", "-o", str(BUILD / "trtos_hello"),
                str(ROOT / "user/trtos_hello.c")], check=True)

def make(name, files):
    with tarfile.open(DIST / name, "w", format=tarfile.USTAR_FORMAT) as tar:
        for arcname, path in sorted(files.items()):
            data = path.read_bytes()
            info = tarfile.TarInfo(arcname)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))

# boot tar: file name without .js = IDB key
make("trtos_boot.tar", {p.stem: p for p in (ROOT / "boot").glob("*.js")})
rootfs = {p.relative_to(ROOT / "rootfs").as_posix(): p for p in (ROOT / "rootfs").rglob("*") if p.is_file()}
rootfs["lib/trtos/kernel/trtos_abi.js"] = BUILD / "trtos_abi.js"
rootfs["bin/trtos_hello"] = BUILD / "trtos_hello"
make("trtos_rootfs.tar", rootfs)
print("built dist/trtos_boot.tar and dist/trtos_rootfs.tar")
