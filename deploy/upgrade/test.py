"""Exercise transaction + actual old/new Node/SQLite/API on temporary data, no network or system changes."""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import build
import upgrade as u

HERE = Path(__file__).resolve().parent
OLD_SOURCE = Path(os.environ.get("ST_BETA2_SOURCE", HERE.parents[2] / "shuangti-beta2")).resolve()
NODE = shutil.which("node")


def fixture(mode, app, data):
    result = subprocess.run([NODE, "--no-warnings", str(HERE / "fixture.cjs"), mode, str(app), str(data)],
                            text=True, capture_output=True, encoding="utf-8", timeout=60)
    if result.returncode:
        raise AssertionError(result.stderr)
    return json.loads(result.stdout or "null")


class Reply:
    status = 200
    def __init__(self, data):
        self.data = data
    def read(self, n):
        return json.dumps(self.data).encode()[:n]


class Sandbox(u.Install):
    def __init__(self, tmp):
        super().__init__(tmp / "root", tmp / "data")
        self.uid = 0 if os.name == "nt" else os.getuid()
        self.original.mkdir(parents=True)
        self.old.mkdir(parents=True)
        shutil.copytree(OLD_SOURCE / "server", self.old / "server")
        shutil.copyfile(OLD_SOURCE / "package.json", self.old / "package.json")
        if json.loads((self.old / "package.json").read_bytes())["version"] != u.OLD:
            raise AssertionError("Requires a clean old version")
        for name in ["bin/node", "NODE-LICENSE", "relay.cjs", "invite.cjs", "pilot-health.cjs", "pilot-qa.cjs"]:
            p = self.old / name
            p.parent.mkdir(exist_ok=True)
            p.write_bytes(b"fixture - never executed")
        self.switch(self.current, self.old)
        self.switch(self.live, self.original)
        fixture("seed", self.old, self.original)
        self.running = True
        self.stops = 0
        self.failures = set()
        self.health(u.OLD)
        self.original_sha = u.sha(self.original / "production/shuangti.sqlite")

    def target(self, p):
        return p.parent / p.read_text()

    def switch(self, p, target):
        # Windows developer mode is not needed. Exercise the same pointer order.
        assert target.is_dir() and target.parent == p.parent
        tmp = p.with_suffix(".stage")
        tmp.write_text(target.name)
        os.replace(tmp, p)
        if target == self.new and "switch" in getattr(self, "failures", set()):
            raise u.Failure("Injected interruption on switch")

    def inspect_data(self, path):
        return sum(f.stat().st_size for f in path.rglob("*") if f.is_file())

    def clone(self, path):
        self.stopped()
        shutil.copytree(self.original, path)
        if "migrate" in self.failures:
            (path / "production/shuangti.sqlite").write_bytes(b"invalid test copy")

    def stop(self):
        self.stops += 1
        self.running = False

    def stopped(self):
        assert not self.running

    def start(self):
        self.running = True

    def migrate(self, path, mode):
        result = subprocess.run([NODE, "--no-warnings", str(self.new / "check.cjs"), mode, str(path)],
                                text=True, capture_output=True, timeout=60)
        u.need(not result.returncode and len(result.stdout) == 64, "Test migration refused: " + str(result.stderr)[:500])
        return result.stdout

    def health(self, version):
        assert self.running
        app = self.target(self.current)
        assert app == (self.old if version == u.OLD else self.new)
        reply = fixture("verify", app, self.target(self.live))
        if "health" in self.failures and version == u.NEW:
            reply["config"]["roles"] = ["assistant", "lead", "admin"]
        class Transport:
            def __init__(self, host, port, timeout):
                assert host == "127.0.0.1" and port == 4317
            def request(self, method, url):
                assert method == "GET" and url.startswith("/api/")
                self.route = url.split("/")[-1]
            def getresponse(self):
                return Reply(reply[self.route])
            def close(self):
                pass
        with patch("http.client.HTTPConnection", Transport):
            u.need(u.probe(4317, version), "Missing role: simulated health error")


class Test(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="st-server-test-")
        cls.path = Path(cls.tmp.name)
        cls.register = []
        cls.digest = build.build(build.SOURCE, cls.path)
        build.build(build.SOURCE, cls.path, check=True)
        with tarfile.open(cls.path / build.ARCHIVE) as tar:
            tar.extractall(cls.path, filter="data")
        cls.package = cls.path / build.PREFIX
        u.bundle(cls.package)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def setUp(self):
        tmp = self.path / self._testMethodName
        self.ctx = contextlib.ExitStack()
        self.addCleanup(self.ctx.close)
        self.ctx.enter_context(contextlib.redirect_stdout(io.StringIO()))
        self.ctx.enter_context(contextlib.redirect_stderr(io.StringIO()))
        self.host = Sandbox(tmp)

    def intact(self):
        p = self.host
        self.assertTrue(p.running)
        self.assertEqual(p.target(p.current),p.old)
        self.assertEqual(p.target(p.live),p.original)
        self.assertEqual(u.sha(p.original / "production/shuangti.sqlite"), p.original_sha)

    def test_application(self):
        h = self.host
        h.apply(self.package)
        self.assertEqual(h.read_state()["phase"], "active")
        self.assertEqual(h.stops, 1)
        self.assertEqual(h.target(h.current), h.new)
        db = h.target(h.live)
        self.assertNotEqual(db, h.original)
        self.assertEqual(u.sha(h.original / "production/shuangti.sqlite"), h.original_sha)
        self.assertEqual(len(list((db/"production/backups").glob("upgrade-*.sqlite"))), 1)
        self.assertTrue((h.new/"bin/node").samefile(h.old/"bin/node"))
        self.assertTrue((h.new/"relay.cjs").samefile(h.old/"relay.cjs"))
        h.apply(self.package)
        self.assertEqual(h.stops, 1)
        h.rollback(h.read_state())
        self.intact()
        h.rollback(h.read_state())
        self.assertEqual(h.stops, 2)
        h.apply(self.package)
        self.assertNotEqual(h.target(h.live), db)
        self.assertTrue(db.is_dir())

    def test_new_write_blocks_rollback(self):
        h = self.host
        h.apply(self.package)
        db = h.target(h.live)
        fixture("write",h.new,db)
        with self.assertRaisesRegex(u.Failure,"已有写入"):
            h.rollback(h.read_state())
        self.assertEqual(db,h.target(h.live))
        self.assertEqual(h.new,h.target(h.current))
        h.health(u.NEW)

    def test_broken_package(self):
        copy = self.host.prefix.parent / "altered"
        shutil.copytree(self.package,copy)
        (copy / "app/server/index.cjs").write_bytes(b"unauthorized")
        with self.assertRaisesRegex(u.Failure,"校验不通过"):
            self.host.apply(copy)
        self.assertEqual(self.host.stops, 0)
        self.intact()

    def test_bad_clone(self):
        self.host.failures.add("migrate")
        with self.assertRaisesRegex(u.Failure,"refused"):
            self.host.apply(self.package)
        self.intact()

    def test_interruption(self):
        self.host.failures.add("switch")
        with self.assertRaisesRegex(u.Failure,"interruption"):
            self.host.apply(self.package)
        self.intact()

    def test_new_server_missing_role(self):
        self.host.failures.add("health")
        with self.assertRaisesRegex(u.Failure,"Missing role"):
            self.host.apply(self.package)
        self.intact()

    def test_resume_journal(self):
        h = self.host
        h.apply(self.package)
        state = h.read_state()
        u.journal(h.state,dict(state,phase="switching"))
        with self.assertRaisesRegex(u.Failure,"重新运行"):
            h.apply(self.package)
        self.intact()

    def test_resume_after_write(self):
        h = self.host
        h.apply(self.package)
        state = h.read_state()
        copy = h.target(h.live)
        u.journal(h.state, dict(state, phase="switching"))
        fixture("write", h.new, copy)
        h.apply(self.package)
        self.assertEqual(h.read_state(), state)
        self.assertEqual(h.stops, 1)
        self.assertEqual(h.target(h.live), copy)
        self.assertTrue(h.running)
        with self.assertRaisesRegex(u.Failure, "已有写入"):
            h.rollback(h.read_state())
        self.assertTrue(h.running)
        self.assertEqual(h.target(h.current), h.new)
        self.assertEqual(h.target(h.live), copy)
        self.assertEqual(u.sha(h.original / "production/shuangti.sqlite"), h.original_sha)

    def test_resume_leader_assignment_requires_health(self):
        h = self.host
        h.apply(self.package)
        state = h.read_state()
        copy = h.target(h.live)
        u.journal(h.state, dict(state, phase="switching"))
        with contextlib.closing(sqlite3.connect(copy / "production/shuangti.sqlite")) as db:
            db.execute("INSERT INTO leaders(userId) VALUES('a')")
            db.commit()
        h.failures.add("health")
        with self.assertRaisesRegex(u.Failure, "Missing role"):
            h.apply(self.package)
        self.assertEqual(h.read_state()["phase"], "switching")
        self.assertEqual(h.target(h.live), copy)
        h.failures.clear()
        h.running = False  # Simulate an interrupted restart.
        h.apply(self.package)
        self.assertTrue(h.running)
        self.assertEqual(h.read_state(), state)
        with self.assertRaisesRegex(u.Failure, "已有写入"):
            h.rollback(h.read_state())
        self.assertEqual(h.target(h.live), copy)

    def test_resume_rejects_different_instance(self):
        h = self.host
        h.apply(self.package)
        state = h.read_state()
        copy = h.target(h.live)
        u.journal(h.state, dict(state, phase="switching"))
        with contextlib.closing(sqlite3.connect(copy / "production/shuangti.sqlite")) as db:
            db.execute("UPDATE meta SET value='unrelated' WHERE key='instance'")
            db.commit()
        with self.assertRaises(u.Failure):
            h.apply(self.package)
        self.assertEqual(h.read_state()["phase"], "switching")
        self.assertEqual(h.target(h.live), copy)
        self.assertEqual(h.stops, 1)
        self.assertTrue(h.running)

    def test_rollback_rejects_unusable_original_before_stopping(self):
        h = self.host
        h.apply(self.package)
        original = h.original / "production/shuangti.sqlite"
        saved = original.with_suffix(".saved")
        original.rename(saved)
        for issue in ("missing", "corrupt", "changed"):
            with self.subTest(issue=issue):
                if issue == "corrupt":
                    original.write_bytes(b"damaged fixture")
                if issue == "changed":
                    shutil.copyfile(saved, original)
                    fixture("write", h.old, h.original)
                with self.assertRaisesRegex(u.Failure, "原始档案"):
                    h.rollback(h.read_state())
                self.assertEqual(h.stops, 1)
                self.assertTrue(h.running)
                self.assertEqual(h.target(h.current), h.new)
                self.assertEqual(h.target(h.live), h.store / h.read_state()["copy"])
        self.assertEqual(u.sha(saved), h.original_sha)

    def test_low_storage(self):
        with patch("shutil.disk_usage") as metric:
            metric.return_value.free = 0
            with self.assertRaisesRegex(u.Failure,"空间不足"):
                self.host.apply(self.package)
        self.assertEqual(self.host.stops, 0)
        self.intact()


if __name__ == "__main__":
    unittest.main(verbosity=2)
