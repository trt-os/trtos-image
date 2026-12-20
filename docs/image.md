covers: `tools/build.py` `tools/mkimage.mjs` `tools/fs_lib.mjs` `tools/wm_host.mjs` `tools/test_fs.mjs` `tools/test_pty.mjs` `tools/test_browse.mjs` `tools/test_edit.mjs` `tools/test_init.js` `tools/test_boot.py` `tools/run_tests.sh` `.github/workflows/release.yml`

# trtos-image: build and whole-system tests
Pins every other trtos repo as a git submodule in `repos/` (`git submodule update --init`), builds the system from them and tests it. A change in any repo reaches the system only when this repo's pin of that repo is updated.

## Build (`tools/build.py`)
Needs clang, wasm-ld and node. Generates `build/trtos_abi.js` and `build/trtos_abi.h` with the `trtos-abi` generator, compiles the shared libraries (`LIBS`: `trtos_gfx` from `trtos-sdk`, `trtos_trtui` from `trtui`) and then the programs against them (`PROGS`, each with its source in its own repo; position independent, they find the libraries at run time), plus the static `trtos_hello_static` (`STATIC`, test image only). Compile and link flags come from `trtos_flags.py` in `trtos-sdk`. Then it writes `dist/trtos_boot.tar` (flat, from the `*.js` of `trtos-boot`; file name without `.js` = IDB key) and `dist/trtos_rootfs.tar` (the kernel core and the image), and `dist/trtos_test_rootfs.tar` for `test_boot.py`. A new program or library must be added to `PROGS` or `LIBS` here and to the lists in `mkimage.mjs`.

## Image (`tools/mkimage.mjs`)
`mkimage.mjs <out.img> <init file> [extra program...]` builds the trtosfs root image from `build/` and the kernel repo: `/sbin/init`, `/bin/trtos_wm`, `/bin/trtos_panel`, `/bin/trtos_menu`, `/bin/trtos_hello`, `/bin/calc_gui`, `/bin/trt-browse`, `/bin/trt-edit`, `/bin/trtui-demo` (and extra programs, the test image's static hello), `/lib/lib*.so` (shared libraries), `/lib/trtos/modules/`, `/lib/trtos/ld.js` (the dynamic linker), `/etc`, `/tmp` (1777), `/root` (0700) and the placeholders for the mount points and devices. `tools/fs_lib.mjs` loads the kernel's trtosfs in Node for it and for the tests.

## First install
Run `build.py` and `repos/trtos-pages/tools/serve.py`, give the page `dist/trtos_boot.tar`, then in the menu pick `dist/trtos_rootfs.tar`, then Retry boot.

## Releases and versions
A release is a GitHub release of this repo tagged `vX.Y.Z`, with `trtos_boot-X.Y.Z.tar`, `trtos_rootfs-X.Y.Z.tar` (the `dist/` files of `build.py`, renamed) and `SHA256SUMS`. Boot and rootfs are released together under one tag, so they share the version. The release page also carries human-readable versions, which are for reading and not installed: `trtos_source-X.Y.Z.tar.gz` (`git archive` of this repo and of every pinned repo in `repos/`, as pinned, docs included) and `trtos_wat-X.Y.Z.tar.gz` (every wasm module `build.py` made, libraries and programs, disassembled by `wasm2wat` to `.wat` text). The workflow makes both before the checksums, so `SHA256SUMS` covers them too.
Versions are numbered like the Linux kernel: `Z` is a fix release, `Y` the major release from 0 to 20, and after major release 20 comes `X+1.0.0` (Linux 4.20 is followed by 5.0), so `X` goes up once per 21 major releases. `Z` restarts at 0 with every new major release.
To release: make sure `main` pins what should ship, then push the tag on `main` (`git tag vX.Y.Z && git push origin vX.Y.Z`). `.github/workflows/release.yml` rejects a tag that is not a valid version or not on `main`, runs `run_tests.sh`, builds and publishes. Nothing is built by hand.

## Tests
`tools/run_tests.sh` runs build, the three Node tests and the per-repo docs checks and prints only failures. `test_boot.py` is separate: it needs Chromium.
- `tools/test_fs.mjs`: filesystem unit and crash tests on `trtosfs` (no build needed).
- `tools/test_pty.mjs`: the pty and tty kernel modules in Node (opening, line discipline, termios, VMIN/VTIME, hang-up); needs the build for the generated ABI.
- `tools/wm_host.mjs`: the test host for window clients: the real kernel modules (syscall, vfs, pipe) on the built root image, a second trtosfs as the `/mnt/opfs` mount, and a player of the WM's part (CONFIGURE, mouse, keys) that rebuilds the window from the `PIXELS` requests and finds text by drawing it in white with the font (an exact match, so it also matches inside longer text). `TRTOS_SHOTS=<dir>` saves PNGs.
- `tools/test_browse.mjs` and `tools/test_edit.mjs`: run `/bin/trt-browse` and `/bin/trt-edit` on that host (after `build.py`); what they check is in those repos' docs.
- `tools/test_init.js`: replaces init in the test rootfs; exercises file, pipe, poll and spawn syscalls and permissions, and runs `trtos_hello` (dynamically linked) and `trtos_hello_static` as window clients over pipes it creates: configure, first frame, hover, press, click, close.
- `tools/test_boot.py`: end to end in headless Chromium (python playwright): boots, installs both tars, drives the window manager with the mouse and keyboard and checks canvas pixels; what it checks is in `wm.md` of `trtos-wm`. Its coordinates assume a 1280x720 viewport.
