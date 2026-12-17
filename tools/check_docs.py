#!/usr/bin/env python3
"""Fails on: dead repo paths in docs, uncovered source files, outdated abi.md, source changed without its doc.
--reviewed skips the last check, only after confirming the doc is still accurate."""
import pathlib, re, subprocess, sys
from gen_abi import ROOT, generate

docs = [ROOT / "CLAUDE.md", *sorted((ROOT / "docs").glob("*.md"))]
errors, covers = [], {}
for doc in docs:
    name, text = doc.relative_to(ROOT).as_posix(), doc.read_text()
    for path in re.findall(r"`((?:abi|boot|docs|rootfs|tools|user)/[\w./-]+)`", text):
        if not (ROOT / path).exists():
            errors.append(f"{name}: no such path {path}")
    for line in text.splitlines():
        if line.startswith("covers:"):
            for path in re.findall(r"`([^`]+)`", line):
                covers[path] = name

def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout.split()

exempt = {"tools/gen_abi.py", "tools/check_docs.py", "tools/hooks/pre-commit", ".gitignore", "CLAUDE.md"}
for path in git("ls-files", "--cached", "--others", "--exclude-standard"):
    if (ROOT / path).exists() and path not in covers and path not in exempt and not path.startswith("docs/"):
        errors.append(f"{path}: not covered by any doc")

if (ROOT / "docs/abi.md").read_text() != generate()[2]:
    errors.append("docs/abi.md is outdated: run tools/gen_abi.py")

if "--reviewed" not in sys.argv and git("rev-parse", "--verify", "-q", "HEAD"):
    changed = set(git("diff", "--name-only", "HEAD"))
    for path in sorted(changed):
        if path in covers and covers[path] not in changed:
            errors.append(f"{path} changed but {covers[path]} did not (check it, then --reviewed or SKIP_DOC_SYNC=1 git commit)")

print("\n".join(errors) or "docs ok")
sys.exit(bool(errors))
