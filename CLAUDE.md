# trtos-image
Pins every trtos repo as a submodule, builds the boot and rootfs tars, holds the whole-system tests. Part of trtos (a Unix-like OS inside Chromium), see https://github.com/trt-os/trtos-pages for the overview and the list of repos.
The project is entirely AI-written and AI-maintained. Code need only be clear to an AI session; don't overcomplicate it.

## Docs must never go stale
- A change is not finished until every doc it affects is updated, in the same commit. Docs of this repo: `docs/` (image).
- If a doc disagrees with the code, work out which is wrong and fix it before building on either.
- Delete docs for things that no longer exist.
- `tools/check_docs.py` runs as a pre-commit hook. It can't judge prose, so verify that yourself. It is the same file in every repo.

## Rules
- Branches: `main` is finished work, `dev` is unfinished work; open a PR dev to main only when the checks pass.
- Releases: push a tag `vX.Y.Z` on `main` (scheme in `docs/image.md`); CI tests, builds and publishes. Never upload by hand.
- Run tests rarely and targeted: `tools/run_tests.sh` prints only failures.

## Commands
    git config core.hooksPath tools/hooks   # once per clone
    git submodule update --init
    python3 tools/build.py   # dist/*.tar (clang + wasm-ld + node)
    tools/run_tests.sh
    python3 tools/test_boot.py   # needs python playwright + chromium (not part of run_tests.sh)
