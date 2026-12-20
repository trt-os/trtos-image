#!/usr/bin/env python3
"""Builds dist/trtos_boot.tar (flat) and dist/trtos_rootfs.tar. Needs clang, wasm-ld and node."""
import io, pathlib, subprocess, sys, tarfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
BUILD, DIST = ROOT / "build", ROOT / "dist"

subprocess.run([sys.executable, str(ROOT / "tools/gen_abi.py")], check=True)
DIST.mkdir(exist_ok=True)

# Shared libraries (build/lib<name>.so, installed in /lib): sources, and the libraries each one needs.
LIBS = {
    "trtos_gfx": (["trtos_gfx.c"], []),
    "trtos_trtui": (["trtos_trtui_core.c", "trtos_trtui_widgets.c"], ["trtos_gfx"]),
}
# Programs (installed in /bin): the libraries they need. They are position independent and find the libraries at run time.
PROGS = {"trtos_hello": ["trtos_trtui"], "trtos_wm": ["trtos_gfx"], "trtos_panel": ["trtos_trtui"], "trtos_menu": ["trtos_trtui"], "calc_gui": ["trtos_trtui"], "trt-browse": ["trtos_trtui"], "trt-edit": ["trtos_gfx"]}
STATIC = ["trtos_hello"]   # also built as one self-contained file, <name>_static, to keep static linking working (test image only)

CC = ["clang", "--target=wasm32", "-O2", "-nostdlib", "-matomics", "-mbulk-memory", "-Wall", "-I", str(BUILD), "-I", str(ROOT / "user")]
MEM = ["-Wl,--import-memory", "-Wl,--shared-memory", "-Wl,--max-memory=16777216", "-Wl,--no-entry"]
so = lambda lib: str(BUILD / ("lib" + lib + ".so"))
src = lambda name: str(ROOT / "user" / name)

def cc(*args):   # wasm-ld warns on every shared library that the format is "not yet stable"; say nothing else is wrong
    run = subprocess.run(CC + list(args), capture_output=True, text=True)
    sys.stderr.write("".join(l + "\n" for l in run.stderr.splitlines() if "is not yet stable" not in l))
    if run.returncode: sys.exit(run.returncode)

def needs_all(libs):   # libs plus everything they need, each once
    out = []
    for lib in libs:
        for dep in needs_all(LIBS[lib][1]) + [lib]:
            if dep not in out: out.append(dep)
    return out

for lib in LIBS:   # in dependency order (LIBS is written that way)
    sources, deps = LIBS[lib]
    cc("-fPIC", "-shared", *MEM, "-o", so(lib), *[src(f) for f in sources], *[so(d) for d in deps])
for prog, libs in PROGS.items():
    cc("-fPIC", "-Wl,-pie", "-Wl,--experimental-pic", *MEM, "-o", str(BUILD / prog), src(prog + ".c"), *[so(l) for l in libs])
for prog in STATIC:
    sources = [src(f) for lib in needs_all(PROGS[prog]) for f in LIBS[lib][0]]
    cc(*MEM, "-o", str(BUILD / (prog + "_static")), src(prog + ".c"), *sources)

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

def rootfs(name, init, extra=()):   # extra: more programs from build/ for /bin
    subprocess.run(["node", str(ROOT / "tools/mkimage.mjs"), str(BUILD / "trtos_root.img"), str(init), *extra], check=True)
    make(name, {**boot, "trtos_root.img": BUILD / "trtos_root.img"})

rootfs("trtos_rootfs.tar", ROOT / "rootfs/image/sbin/init")
rootfs("trtos_test_rootfs.tar", ROOT / "tools/test_init.js", [p + "_static" for p in STATIC])     # for test_boot.py
print("built dist/trtos_boot.tar and dist/trtos_rootfs.tar")
