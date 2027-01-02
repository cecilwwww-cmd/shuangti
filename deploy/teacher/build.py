#!/usr/bin/env python3
"""Build the teacher gateway and its SHA-256 sidecar offline. --check never writes."""
import argparse
import gzip
import hashlib
import io
import os
from pathlib import Path
import runpy
import stat
import tarfile
import tempfile


SOURCE = Path(__file__).resolve().parents[2]
RELEASE = "2.1.3"
PREFIX = "shuangti-teacher-service-v" + RELEASE
ARCHIVE = PREFIX + ".tar.gz"
CHECKSUM = ARCHIVE + ".sha256"
FILES = {
    "README.md": 0o644,
    "gateway.cjs": 0o644,
    "install.sh": 0o755,
    "service.cjs": 0o644,
    "shuangti-teacher.service": 0o644,
}
LIMIT = 1024 * 1024


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def regular(path, directory=False):
    info = path.lstat()
    expected = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    reparse = getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    require(expected and not reparse, "Expected ordinary file or directory: " + path.name)
    return info


def select(source):
    folder = source / "deploy" / "teacher"
    regular(folder.parent, directory=True)
    regular(folder, directory=True)
    audit = runpy.run_path(str(SOURCE / "tools/audit-release.py"))["Audit"]()
    result = {}
    for name in FILES:
        path = folder / name
        info = regular(path)
        require(0 < info.st_size <= LIMIT, "Invalid size: " + name)
        data = path.read_bytes()
        require(len(data) == info.st_size and b"\r" not in data and not data.startswith(b"\xef\xbb\xbf"),
                "Use plain UTF-8 and LF line endings: " + name)
        if name == "install.sh":
            require(data.startswith(b"#!/"), "Expected an executable Linux installer")
        audit.check("deploy/teacher/" + name, name, lambda: data)
        result[name] = data
    require(not audit.issues, "Teacher service privacy check failed")
    return result


def archive(files):
    require(files.keys() == FILES.keys(), "Unexpected teacher service file list")
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode="wb", filename="", mtime=0, compresslevel=9) as gz:
        with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            for name in sorted(FILES):
                entry = tarfile.TarInfo(PREFIX + "/" + name)
                entry.mode = FILES[name]
                entry.size = len(files[name])
                entry.uid = entry.gid = entry.mtime = 0
                entry.uname = entry.gname = "root"
                tar.addfile(entry, io.BytesIO(files[name]))
    blob = stream.getvalue()
    with tarfile.open(fileobj=io.BytesIO(blob), mode="r:gz") as tar:
        for name, item in zip(sorted(FILES), tar, strict=True):
            require(item.name == PREFIX + "/" + name and item.type == tarfile.REGTYPE
                    and not item.linkname and not item.pax_headers and item.mode == FILES[name]
                    and item.uid == item.gid == item.mtime == 0 and item.uname == item.gname == "root"
                    and tar.extractfile(item).read() == files[name], "Archive readback failed: " + name)
    return blob


def write_atomic(path, data):
    temp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    staged = Path(temp.name)
    try:
        with temp:
            temp.write(data)
        os.replace(staged, path)
    finally:
        staged.unlink(missing_ok=True)


def build(source=SOURCE, *, check=False):
    blob = archive(select(source))
    digest = hashlib.sha256(blob).hexdigest()
    items = {ARCHIVE: blob, CHECKSUM: (digest + "  " + ARCHIVE + "\n").encode("ascii")}
    out = source / "dist" / "service"
    for folder in (out.parent, out):
        if not check:
            folder.mkdir(exist_ok=True)
        regular(folder, directory=True)
    require({p.name for p in out.iterdir()} <= items.keys(), "Unexpected file in dist/service")
    for name in items:
        if os.path.lexists(out / name):
            regular(out / name)
    for name, data in items.items():
        target = out / name
        if not check:
            write_atomic(target, data)
        require(regular(target).st_size == len(data) and target.read_bytes() == data,
                "Rebuild or checksum mismatch: " + name)
    print(ARCHIVE, len(FILES), "files", len(blob), "bytes", "sha256", digest)
    return digest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare both existing artifacts with a fresh in-memory build")
    build(check=parser.parse_args().check)
