"""Offline tests for the teacher service package. No installation, server or private data."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import importlib.util
import io
import os
from pathlib import Path
import stat
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("teacher_release", ROOT / "deploy/teacher/build.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
PREFIX = "shuangti-teacher-service-v2.1.3"
ARCHIVE = PREFIX + ".tar.gz"
CHECKSUM = ARCHIVE + ".sha256"
NAMES = ["README.md", "gateway.cjs", "install.sh", "service.cjs", "shuangti-teacher.service"]


class TeacherRelease(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="st-teacher-release-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.source = self.root / "deploy/teacher"
        self.source.mkdir(parents=True)
        self.out = self.root / "dist/service"
        for name in reversed(NAMES):
            data = "#!/bin/sh\nexit 0\n" if name == "install.sh" else "example " + name + "\n"
            (self.source / name).write_bytes(data.encode())

    def build(self, check=False):
        with redirect_stdout(io.StringIO()):
            return release.build(self.root, check=check)

    def inspect(self, blob, folder):
        self.assertEqual(blob[:8], b"\x1f\x8b\x08\x00\x00\x00\x00\x00")
        with tarfile.open(fileobj=io.BytesIO(blob), mode="r:gz") as tar:
            self.assertEqual(tar.getnames(), [PREFIX + "/" + name for name in NAMES])
            for item, name in zip(tar.getmembers(), NAMES, strict=True):
                self.assertEqual(item.type, tarfile.REGTYPE)
                self.assertFalse(item.linkname or item.pax_headers)
                self.assertEqual((item.uid, item.gid, item.mtime, item.uname, item.gname), (0, 0, 0, "root", "root"))
                self.assertEqual(item.mode, 0o755 if name == "install.sh" else 0o644)
                self.assertEqual(tar.extractfile(item).read(), (folder / name).read_bytes())

    def test_only_five_files_and_exact_checksum(self):
        (self.source / "unexpected.txt").write_bytes(b"fixture outside the allowlist")
        (self.source / "build.py").write_bytes(b"not shipped")
        digest = self.build()
        self.assertEqual({p.name for p in self.out.iterdir()}, {ARCHIVE, CHECKSUM})
        self.assertFalse((self.root / "dist/downloads").exists())
        blob = (self.out / ARCHIVE).read_bytes()
        self.inspect(blob, self.source)
        self.assertEqual(digest, hashlib.sha256(blob).hexdigest())
        self.assertEqual((self.out / CHECKSUM).read_bytes(), f"{digest}  {ARCHIVE}\n".encode())

    def test_reproducible_independent_of_mtimes_and_input_order(self):
        first = self.build()
        blob = (self.out / ARCHIVE).read_bytes()
        for name in NAMES:
            os.utime(self.source / name, (1234567890, 1234567890))
        self.assertEqual(self.build(), first)
        files = release.select(self.root)
        self.assertEqual(release.archive(dict(reversed(list(files.items())))), blob)
        self.assertEqual(self.build(check=True), first)

    def test_check_never_creates_or_repairs_outputs(self):
        with self.assertRaises(FileNotFoundError):
            self.build(check=True)
        self.assertFalse(self.out.exists())
        for name in (ARCHIVE, CHECKSUM):
            self.build()
            path = self.out / name
            data = path.read_bytes()
            corrupt = bytes([data[0] ^ 1]) + data[1:]
            path.write_bytes(corrupt)
            with self.assertRaises(ValueError):
                self.build(check=True)
            self.assertEqual(path.read_bytes(), corrupt)
        self.build()
        (self.source / "README.md").write_bytes(b"updated\n")
        with self.assertRaises(ValueError):
            self.build(check=True)
        (self.out / "unexpected.txt").write_bytes(b"keep")
        with self.assertRaises(ValueError):
            self.build()

    def test_manifest_and_unsafe_inputs(self):
        files = release.select(self.root)
        for name in ("../outside", "folder/file", "installer.sh", "INSTALL.SH"):
            with self.assertRaises(ValueError):
                release.archive({**files, name: b"x"})
        with self.assertRaises(ValueError):
            release.archive({k: v for k, v in files.items() if k != "service.cjs"})
        for data in (b"", b"#!/bin/sh\r\n", b"#!/bin/sh\n\x00", b"# no interpreter\n",
                     b"#!/bin/sh\n" + b"x" * release.LIMIT, b"#!/bin/sh\n# gh" + b"p_" + b"Z" * 36):
            (self.source / "install.sh").write_bytes(data)
            with redirect_stderr(io.StringIO()), self.assertRaises(ValueError):
                self.build()
        self.assertFalse(self.out.exists())

    def test_check_rejects_matching_checksum_for_wrong_sources(self):
        self.build()
        files = release.select(self.root)
        files["gateway.cjs"] = b"different service code\n"
        other = release.archive(files)
        (self.out / ARCHIVE).write_bytes(other)
        digest = hashlib.sha256(other).hexdigest()
        (self.out / CHECKSUM).write_bytes(f"{digest}  {ARCHIVE}\n".encode())
        with self.assertRaises(ValueError):
            self.build(check=True)

    def test_no_symbolic_paths_reparse_points_or_hard_links(self):
        for mode, links, attrs in ((stat.S_IFLNK, 1, 0), (stat.S_IFREG, 1, stat.FILE_ATTRIBUTE_REPARSE_POINT),
                                   (stat.S_IFREG, 2, 0), (stat.S_IFDIR, 1, 0)):
            info = SimpleNamespace(st_mode=mode, st_nlink=links, st_file_attributes=attrs)
            with patch.object(Path, "lstat", return_value=info), self.assertRaises(ValueError):
                release.regular(self.source / "install.sh")

    def test_real_release_sources_roundtrip(self):
        files = release.select(ROOT)
        self.inspect(release.archive(files), ROOT / "deploy/teacher")


if __name__ == "__main__":
    unittest.main()
