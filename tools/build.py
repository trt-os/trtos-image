#!/usr/bin/env python3
"""Builds dist/trtos_boot.tar (flat), dist/trtos_rootfs.tar and dist/trtos_test_rootfs.tar from the repos pinned in repos/.
Needs clang, wasm-ld and node, and `git submodule update --init`."""
import io, pathlib, subprocess, sys, tarfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
BUILD, DIST, REPOS = ROOT / "build", ROOT / "dist", ROOT / "repos"
for name in ("trtos-abi", "trtos-sdk", "trtui", "trtos-kernel", "trtos-boot", "trtos-wm", "trt-browse", "trt-edit", "trt-term", "termdemo", "calc_gui", "trtos_hello", "trtui-demo"):
    if not (REPOS / name).is_dir() or not any((REPOS / name).iterdir()):
        sys.exit(f"repos/{name} is empty: run `git submodule update --init`")
sys.path.insert(0, str(REPOS / "trtos-sdk/tools"))
from trtos_flags import cc, SHARED, PROGRAM, STATIC as STATIC_FLAGS

subprocess.run([sys.executable, str(REPOS / "trtos-abi/tools/gen_abi.py"), "--out", str(BUILD)], check=True)
DIST.mkdir(exist_ok=True)

INCLUDES = [BUILD, REPOS / "trtos-sdk/include", REPOS / "trtui/include"]
# Shared libraries (build/lib<name>.so, installed in /lib): sources, the libraries each one needs, extra include dirs.
LIBS = {
    "trtos_gfx": ([REPOS / "trtos-sdk/src/trtos_gfx.c"], [], []),
    "trtos_trtui": ([REPOS / "trtui/src/trtos_trtui_core.c", REPOS / "trtui/src/trtos_trtui_widgets.c"], ["trtos_gfx"], [REPOS / "trtui/src"]),
}
# Programs (installed in /bin): source, and the libraries they need. They are position independent and find the libraries at run time.
PROGS = {
    "trtos_hello": (REPOS / "trtos_hello/src/trtos_hello.c", ["trtos_trtui"]),
    "trtos_wm": (REPOS / "trtos-wm/src/trtos_wm.c", ["trtos_gfx"]),
    "trtos_panel": (REPOS / "trtos-wm/src/trtos_panel.c", ["trtos_trtui"]),
    "trtos_menu": (REPOS / "trtos-wm/src/trtos_menu.c", ["trtos_trtui"]),
    "calc_gui": (REPOS / "calc_gui/src/calc_gui.c", ["trtos_trtui"]),
    "trt-browse": (REPOS / "trt-browse/src/trt-browse.c", ["trtos_trtui"]),
    "trt-edit": (REPOS / "trt-edit/src/trt-edit.c", ["trtos_gfx"]),
    "trtui-demo": (REPOS / "trtui-demo/src/trtui-demo.c", ["trtos_trtui"]),
    "trt-term": (REPOS / "trt-term/src/trt-term.c", ["trtos_gfx"]),
    "termdemo": (REPOS / "termdemo/src/termdemo.c", []),
}
STATIC = ["trtos_hello"]   # also built as one self-contained file, <name>_static, to keep static linking working (test image only)

so = lambda lib: BUILD / ("lib" + lib + ".so")

def needs_all(libs):   # libs plus everything they need, each once
    out = []
    for lib in libs:
        for dep in needs_all(LIBS[lib][1]) + [lib]:
            if dep not in out: out.append(dep)
    return out

for lib, (sources, deps, extra) in LIBS.items():   # in dependency order (LIBS is written that way)
    cc(INCLUDES + extra, *SHARED, "-o", so(lib), *sources, *[so(d) for d in deps])
for prog, (source, libs) in PROGS.items():
    cc(INCLUDES, *PROGRAM, "-o", BUILD / prog, source, *[so(l) for l in libs])
for prog in STATIC:
    libs = needs_all(PROGS[prog][1])
    cc(INCLUDES + [d for lib in libs for d in LIBS[lib][2]], *STATIC_FLAGS, "-o", BUILD / (prog + "_static"), PROGS[prog][0], *[s for lib in libs for s in LIBS[lib][0]])

def make(name, files):
    with tarfile.open(DIST / name, "w", format=tarfile.USTAR_FORMAT) as tar:
        for arcname, path in sorted(files.items()):
            data = path.read_bytes()
            info = tarfile.TarInfo(arcname)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))

# boot tar: file name without .js = IDB key
make("trtos_boot.tar", {p.stem: p for p in (REPOS / "trtos-boot/boot").glob("*.js")})
kernel_rootfs = REPOS / "trtos-kernel/rootfs"
boot = {p.relative_to(kernel_rootfs).as_posix(): p for p in (kernel_rootfs / "boot").rglob("*.js")}
boot["boot/trtos_core/trtos_abi.js"] = BUILD / "trtos_abi.js"

def rootfs(name, init, extra=()):   # extra: more programs from build/ for /bin
    subprocess.run(["node", str(ROOT / "tools/mkimage.mjs"), str(BUILD / "trtos_root.img"), str(init), *extra], check=True)
    make(name, {**boot, "trtos_root.img": BUILD / "trtos_root.img"})

rootfs("trtos_rootfs.tar", kernel_rootfs / "image/sbin/init")
rootfs("trtos_test_rootfs.tar", ROOT / "tools/test_init.js", [p + "_static" for p in STATIC])     # for test_boot.py
print("built dist/trtos_boot.tar and dist/trtos_rootfs.tar")
