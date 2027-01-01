#!/usr/bin/env python3
"""Deterministic, offline build of the existing Linux service upgrade. No Git or network."""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import runpy
import stat
import tarfile

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent.parent
RELEASE = "2.1.0"
PREFIX = "shuangti-server-v" + RELEASE
ARCHIVE = PREFIX + ".tar.gz"
URL = "https://github.com/cecilwwww-cmd/shuangti/releases/download/v" + RELEASE + "/" + ARCHIVE
SERVER = "admin ai api auth backup db demo fields index records scope work".split()
STATIC = re.compile(r"public/(?:admin/|learning/)?[a-z][a-z-]*\.(?:css|js|html|svg)")
VENDOR = re.compile(r"public/vendor/(?:katex\.min\.(?:css|js)|lucide\.min\.js|(?:KATEX|LUCIDE)-LICENSE\.txt"
                    r"|fonts/KaTeX_[A-Za-z0-9]+-[A-Za-z]+\.woff2)")
MANUAL = re.compile(r"manual/(?:(?:home|manual|mark|guide|index|history|release|download)\.(?:css|html|js|svg)"
                    r"|images/(?:admin|assessment|assignment|boards|chapters|home|lead|profile|qa|tasks|terms)(?:-night)?\.png)")


def ensure(condition, reason):
    if not condition:
        raise ValueError(reason)


def read(root, name):
    path = root / name
    p = path
    while p != root:
        ensure(not p.is_symlink() and not getattr(p, "is_junction", lambda: False)(), "Symbolic source path")
        p = p.parent
    st = path.stat()
    ensure(stat.S_ISREG(st.st_mode) and 0 < st.st_size <= 8 * 1024 * 1024, "Unexpected source file")
    return path.read_bytes()


def select(root):
    root = root.resolve()
    names = ["package.json", "THIRD_PARTY.md", "LICENSE"] + ["server/" + n + ".cjs" for n in SERVER]
    for section in ("public", "manual"):
        for file in sorted((root / section).rglob("*")):
            if file.is_dir():
                continue
            rel = file.relative_to(root).as_posix()
            if rel == "manual/PRODUCT.md":
                continue
            ensure(any(pattern.fullmatch(rel) for pattern in (STATIC, VENDOR, MANUAL)), "Unexpected asset or private file")
            names.append(rel)
    required = {"public/index.html", "public/admin/index.html", "public/assignment.js", "public/assignment.css",
                "public/base.js", "public/vendor/lucide.min.js", "public/vendor/katex.min.js", "manual/index.html",
                "manual/home.html", "manual/download.html"}
    ensure(required <= set(names), "One or more runtime assets are missing")
    payload = {"app/" + name: read(root, name) for name in names}
    payload.update({name: read(HERE, name) for name in ("upgrade.py", "check.cjs", "README.md")})
    pkg = json.loads(payload["app/package.json"])
    ensure(pkg["version"] == RELEASE and pkg["name"] == "shuangti", "Not this release")
    ensure(("VERSION = '" + RELEASE + "'").encode() in payload["app/public/base.js"], "UI release mismatch")
    audit = runpy.run_path(str(root / "tools/audit-release.py"))["Audit"]()
    for name, data in sorted(payload.items()):
        label = name.removeprefix("app/")
        audit.check(label, label, lambda: data)
    ensure(not audit.issues, "Privacy audit did not pass")
    hashes = {name: hashlib.sha256(data).hexdigest() for name, data in payload.items()}
    checks = {"from": "2.1.0-beta.2", "to": RELEASE, "files": hashes}
    payload["files.json"] = json.dumps(checks, separators=(",", ":"), sort_keys=True).encode("ascii") + b"\n"
    return payload


def archive(payload):
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode="wb", mtime=0, filename="", compresslevel=9) as gz:
        with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            for name, data in sorted(payload.items()):
                info = tarfile.TarInfo(PREFIX + "/" + name)
                info.size = len(data)
                info.mode = 0o644
                info.uid = info.gid = info.mtime = 0
                info.uname = info.gname = "root"
                tar.addfile(info, io.BytesIO(data))
    data = stream.getvalue()
    ensure(len(data) < 8 * 1024 * 1024, "Unexpected server bundle size")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        entries = tar.getmembers()
        ensure(len(entries) == len(payload), "Archive entry mismatch")
        for member, name in zip(entries, sorted(payload)):
            ensure(member.name == PREFIX + "/" + name and member.isreg() and
                   tar.extractfile(member).read() == payload[name], "Archive readback failed")
    return data


def command(digest, offline=False):
    source = ('test -f "$HOME/' + ARCHIVE + '";cp -- "$HOME/' + ARCHIVE + '" u.gz' if offline else
              "curl -fsSL --proto =https --proto-redir =https --retry 2 --connect-timeout 12 "
              "--max-time 150 --max-filesize 8388608 -o u.gz " + URL)
    return ('(set -eu;umask 077;test "$(id -u)" = 0 || { echo "Use a root terminal";exit 1; };'
            'd=$(mktemp -d);cd "$d";' +
            source + ";echo '" + digest + "  u.gz' | sha256sum -c -;tar -xzf u.gz --no-same-owner;"
            "python3 -IB " + PREFIX + "/upgrade.py apply)")


def build(root, out, check=False):
    payload = select(root)
    blob = archive(payload)
    digest = hashlib.sha256(blob).hexdigest()
    items = {ARCHIVE: blob, ARCHIVE + ".sha256": (digest + "  " + ARCHIVE + "\n").encode(),
             "download-command.txt": (command(digest) + "\n").encode(),
             "offline-command.txt": (command(digest, True) + "\n").encode()}
    if not check:
        out.mkdir(exist_ok=True, parents=True)
    for name, data in items.items():
        path = out / name
        if not check:
            tmp = out / (name + ".new")
            with tmp.open("xb") as writer:
                writer.write(data)
            os.replace(tmp, path)
        ensure(path.read_bytes() == data, "Release or command differs from the verified build")
    print(ARCHIVE, len(payload), "files", len(blob), "bytes", "sha256", digest)
    return digest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--out", type=Path, default=SOURCE / "dist" / "server")
    parser.add_argument("--check", action="store_true")
    opts = parser.parse_args()
    build(opts.source.resolve(), opts.out.resolve(), opts.check)
