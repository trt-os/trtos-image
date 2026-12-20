#!/bin/bash
# Fast checks, prints only failures (exit status 1 if any). test_boot.py needs Chromium and is not run here.
cd "$(dirname "$0")/.." || exit 1
fail=0
run() { local name=$1; shift; local out; out=$("$@" 2>&1) || { echo "FAIL $name"; echo "$out" | tail -15; fail=1; }; }
run build python3 tools/build.py
run test_fs node tools/test_fs.mjs
run test_pty node tools/test_pty.mjs
run test_browse node tools/test_browse.mjs
run test_edit node tools/test_edit.mjs
run test_term node tools/test_term.mjs
run docs:image python3 tools/check_docs.py --reviewed
for repo in repos/*/; do
  name=$(basename "$repo")
  [ -f "$repo/tools/check_docs.py" ] || { echo "FAIL docs:$name has no tools/check_docs.py"; fail=1; continue; }
  cmp -s tools/check_docs.py "$repo/tools/check_docs.py" || { echo "FAIL docs:$name check_docs.py differs from trtos-image's copy"; fail=1; }
  run "docs:$name" python3 "$repo/tools/check_docs.py" --reviewed
done
[ $fail = 0 ] && echo "all passed"
exit $fail
