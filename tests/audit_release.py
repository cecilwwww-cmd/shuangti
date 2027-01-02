"""Run from the repository root with python -B -m unittest discover -s tests -p "audit*.py"."""
from contextlib import redirect_stderr, redirect_stdout
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO, StringIO
from pathlib import Path
import hashlib
import json
import stat
import unittest
from unittest.mock import MagicMock, patch
from zipfile import ZipFile, ZipInfo

spec = spec_from_file_location("audit_release", Path(__file__).resolve().parents[1] / "tools/audit-release.py")
audit = module_from_spec(spec)
spec.loader.exec_module(audit)

MARKER = "gh" + "p_" + ("Z" * 36)  # synthetic, never contact an external service


def make_zip(entries=(), vault="双提教师端"):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        archive.writestr(vault + "/" + audit.PLUGIN + "manifest.json", '{"id":"shuangti-sync"}')
        for path, body in entries:
            archive.writestr(path if isinstance(path, ZipInfo) else vault + "/" + path, body)
    stream.seek(0)
    return stream


class ReleaseAuditTests(unittest.TestCase):
    def setUp(self):
        self.log = StringIO()
        redirect = redirect_stderr(self.log)
        redirect.__enter__()
        self.addCleanup(redirect.__exit__, None, None, None)
        self.audit = audit.Audit()

    def test_only_staged_blobs_are_read(self):
        oid = b"f" * 40
        row = b"100644 " + oid + b" 0\tnot-present-in-worktree.md\0"
        data = b"first line\n" + MARKER.encode()
        git = MagicMock()
        git.__enter__.return_value = git
        git.wait.return_value = 0
        git.stdout = BytesIO(oid + b" blob %d\n" % len(data) + data + b"\n")
        with patch.object(audit.subprocess, "check_output", return_value=row) as ls, \
                patch.object(audit.subprocess, "Popen", return_value=git) as process, \
                patch("builtins.open", side_effect=AssertionError("opened a worktree file")):
            self.audit.index()
        self.assertEqual(ls.call_args.args[0], ["git", "ls-files", "--stage", "-z"])
        self.assertEqual(process.call_args.args[0], ["git", "cat-file", "--batch"])
        git.stdin.write.assert_called_once_with(oid + b"\n")
        self.assertEqual(self.audit.issues, 1)
        self.assertIn(":2 - ", self.log.getvalue())
        self.assertNotIn(MARKER, self.log.getvalue())

    def test_contacts_paths_and_keys(self):
        for text in (
            MARKER, "sk" + "-" + "q" * 28, "-----BEGIN " + "PRIVATE KEY-----",
            "apiKey" + " = 'invented-local-value'", 'password' + '="something"',
            "MY_TOKEN" + "=abc123", "username" + "='invented-account'", "password" + "=123",
            "ST_AI_KEY" + "=Xx99Xx99Xx99", "Bearer " + "a" * 24,
            "https://" + "account:never-use-this@example.org",
            "file:///" + "Users/owner/docs", r"\\" + r"host\school\docs", "138" + "00000000", "person" + "@" + "mail.domain.cn",
            "学生姓名" + "：样本甲", '{"students"' + ':[{"id":1}]}',
            "X:" + r"\\Users" + r"\\someone\\notes", "/Us" + "ers/person/notes",
            "D%3A" + "%5Cnotes%5Cprivate", "/ho" + "me/person/folder",
            "http://192." + "168.33.1/", "http://172." + "31.1.1/",
            "http://" + "intranet", "https://" + "portal.internal/", "http://" + "[fd00::7]:4317/",
        ):
            with self.subTest(case=text[:3]):
                self.assertTrue(list(audit.inspect_text("file.txt", text)))

    def test_examples_are_allowed(self):
        for path, text in (
            ("tests/flow.cjs", "const teacherPassword = 'Fictional test password 428'"),
            ("tests/ai.test.cjs", "process.env.ST_AI_KEY='unit-test-only'"),
            ("server/demo.cjs", "password:'Demo-Winter42'"),
            ("server/auth.cjs", "method === 'password' ? body.currentPassword : body.password;"),
            ("deploy/README.md", "http://127.0.0.1:4317 https://sync.example.org me@example.com"),
            ("manual/guide.js", "D:" + r"\\backup\\snapshot.sqlite"),
        ):
            self.assertEqual(list(audit.inspect_text(path, text)), [])
        self.assertTrue(list(audit.inspect_text("tests/flow.cjs", MARKER)))

    def test_sensitive_paths_rejected_before_read(self):
        for path in (
            "data/notes.md", "server/users.json", ".env", ".env.local", "archive.tar.gz",
            "demo.sqlite-wal", "demo.db-shm", "history.sql", "名单.xlsx", ".obsidian/app.json",
            "nested/credentials.json", "config.json", "private.key", "snapshot.json", "main.js.bak",
            "accounts.csv", "test.local.md", "../unsafe", "public/vendor/dump.zip",
        ):
            with self.subTest(path=path):
                before = self.audit.issues
                self.audit.check(path, "test", lambda: self.fail("read sensitive file"))
                self.assertGreater(self.audit.issues, before)

    def test_roster_program_and_tests_still_scan_their_contents(self):
        program = {"public/admin/roster-model.js", "public/admin/roster-ui.js",
                   "public/admin/roster-submit.js", "public/admin/roster.css"}
        tests = {"tests/roster-model.test.mjs", "tests/roster-ui.mjs", "tests/roster-submit.test.mjs"}
        self.assertEqual(audit.ROSTER_PROGRAM, program)
        self.assertEqual(audit.ROSTER_TESTS, tests)
        for path in program | tests:
            with self.subTest(path=path):
                before = self.audit.issues
                self.audit.check(path, "index", lambda: b"/* program */")
                self.assertEqual(self.audit.issues, before)
                for payload in (MARKER.encode(), ("学生姓名" + "：样本甲").encode(), b"\x00", b"\xff"):
                    before = self.audit.issues
                    self.audit.check(path, "index", lambda: payload)
                    self.assertGreater(self.audit.issues, before)
        self.audit.index_paths = program | tests
        for vault in ("双提教师端", "双提主控台"):
            before = self.audit.issues
            self.audit.archive(make_zip([(audit.PLUGIN + path, "/* program */") for path in program], vault), "bundle")
            self.assertEqual(self.audit.issues, before)
            for path in program:
                before = self.audit.issues
                self.audit.archive(make_zip([(audit.PLUGIN + path, MARKER)], vault), "bundle")
                self.assertGreater(self.audit.issues, before)
        self.assertNotIn(MARKER, self.log.getvalue())

    def test_roster_filename_exception_requires_exact_path_and_staged_source(self):
        for path in (
            "roster.js", "roster.csv", "roster/notes.md", "private/roster-ui.js",
            "server/roster-model.js", "public/roster.css", "public/admin/Roster-ui.js",
            "public/admin/roster-ui.js.bak", "public/admin/roster-test.js", "public/admin/roster_2027.csv",
            "tests/roster-ui.js", "tests/roster-submit.test.mjs.json", "nested/public/admin/roster-model.js",
        ):
            with self.subTest(path=path):
                before = self.audit.issues
                self.audit.check(path, "index", lambda: self.fail("read unapproved roster"))
                self.assertGreater(self.audit.issues, before)
        for path in ("public/other/roster-ui.js", "public/admin/roster.txt", "public/admin/roster-model.js.csv",
                     "public/admin/roster-submit.mjs", *audit.ROSTER_TESTS):
            with self.subTest(path=path):
                before = self.audit.issues
                self.audit.archive(make_zip([(audit.PLUGIN + path, "/* not a release file */")]), "bundle")
                self.assertGreater(self.audit.issues, before)
        self.audit.index_paths = set()
        before = self.audit.issues
        self.audit.archive(make_zip([(audit.PLUGIN + "public/admin/roster-ui.js", "/* unstaged */")]), "bundle")
        self.assertGreater(self.audit.issues, before)
        self.assertIn("package file absent from Git index", self.log.getvalue())

    def test_third_party_exceptions_are_narrow(self):
        entries = [(audit.COPILOT + name, MARKER) for name in
                   ("source.zip", "main.js", "styles.css", "manifest.json", "LICENSE")]
        entries += [(audit.PLUGIN + name, MARKER) for name in (
            "runtime/node.exe", "runtime/LICENSE", "public/vendor/katex.min.js",
            "public/vendor/lucide.min.js", "public/vendor/fonts/KaTeX_Size1-Regular.woff2",
        )]
        entries += [(".obsidian/community-plugins.json", '["shuangti-sync","copilot"]'),
                    (".obsidian/workspace.json", '{"lastOpenFiles":[]}'), ("00 从这里开始.md", "示例")]
        self.audit.archive(make_zip(entries), "bundle")
        self.assertEqual(self.audit.issues, 0)
        self.audit.archive(make_zip([(audit.PLUGIN + "runtime/node", b"\xff")], "双提主控台"), "admin")
        self.assertEqual(self.audit.issues, 0)

    def test_zip_checks_own_text_state_and_structure(self):
        link = ZipInfo("双提教师端/" + audit.PLUGIN + "server/linked.cjs")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for path, data in (
            (audit.PLUGIN + "server/index.cjs", MARKER),
            (audit.PLUGIN + "public/vendor/unknown.js", MARKER),
            (audit.PLUGIN + "runtime/data.json", "{}"), (audit.COPILOT + "data.json", "{}"),
            (audit.PLUGIN + "server/../escape", ""), (audit.PLUGIN + "MANIFEST.json", "{}"),
            (".obsidian/workspace.json", '{"lastOpenFiles":["old.md"]}'),
            ("00 从这里开始.md", MARKER), (MARKER + ".txt", ""), (link, "link"),
        ):
            before = self.audit.issues
            self.audit.archive(make_zip([(path, data)]), "bundle")
            self.assertGreater(self.audit.issues, before)
        self.assertNotIn(MARKER, self.log.getvalue())

    def test_opencode_requires_pinned_teacher_binary_and_license(self):
        payload = b"test binary"
        notice = b"test license"
        pin = {"binaryBytes": len(payload), "binarySha256": hashlib.sha256(payload).hexdigest()}
        specs = {"platforms": {p: pin for p in ("windows-x64-baseline", "darwin-x64-baseline", "darwin-arm64")}}
        source = ("module.exports = " + json.dumps(specs) + ";").encode()
        self.audit.check("server/assistant-assets.cjs", "index", lambda: source)
        self.audit.check("public/opencode-license.txt", "index", lambda: notice)

        def entry(name, body, mode=0o755, vault="双提教师端"):
            info = ZipInfo(vault + "/" + audit.PLUGIN + "runtime/" + name)
            info.external_attr = (stat.S_IFREG | mode) << 16
            return info, body

        for name in ("opencode", "opencode.exe"):
            good = [entry(name, payload), entry("opencode-LICENSE.txt", notice, 0o644)]
            self.audit.archive(make_zip(good), "teacher")
        self.assertEqual(self.audit.issues, 0)
        for bad in (
            good[:1], good[1:], good + [entry("opencode", payload)],
            [entry("opencode", b"fake binary"), good[1]],
            [entry("opencode", payload, 0o644), good[1]],
            [good[0], entry("opencode-LICENSE.txt", b"fake license", 0o644)],
            [entry("opencode-backup", payload), good[1]],
        ):
            before = self.audit.issues
            self.audit.archive(make_zip(bad), "teacher")
            self.assertGreater(self.audit.issues, before)
        before = self.audit.issues
        self.audit.archive(make_zip([entry("opencode", payload, vault="双提主控台")], "双提主控台"), "admin")
        self.assertGreater(self.audit.issues, before)

    def test_opaque_binary_and_changed_screenshots(self):
        data = b"\x89PNG\r\n\x1a\n" + b"demo"
        self.audit.check("manual/images/demo.png", "test", lambda: data)
        self.audit.archive(make_zip([(audit.PLUGIN + "manual/images/demo.png", data)]), "bundle")
        self.assertEqual(self.audit.issues, 0)
        self.audit.check("renamed.txt", "test", lambda: b"SQLite format 3\x00")
        self.audit.archive(make_zip([(audit.PLUGIN + "manual/images/demo.png", data + b"new")]), "bundle")
        self.assertEqual(self.audit.issues, 2)

    def test_reject_unstaged_bundle_additions(self):
        self.audit.index_paths = {"server/index.cjs"}
        self.audit.archive(make_zip([(audit.PLUGIN + "server/index.cjs", "module.exports = {};")]), "bundle")
        self.assertEqual(self.audit.issues, 0)
        self.audit.archive(make_zip([(audit.PLUGIN + "server/notes.md", "notes")]), "bundle")
        self.assertEqual(self.audit.issues, 1)

    def test_encoded_json_and_multiline_data(self):
        for sample in ('{"note":"\\u0067' + MARKER[1:] + '"}', '{"contacts": [\n{"name": "sample"}\n]}'):
            before = self.audit.issues
            self.audit.check("project.json", "test", lambda: sample.encode())
            self.assertGreater(self.audit.issues, before)
        self.assertNotIn(MARKER, self.log.getvalue())

    def test_missing_packages_or_failed_git_cannot_pass(self):
        with patch.object(audit.Audit, "index"), patch.object(Path, "glob", return_value=[]), \
                patch.object(audit.sys, "argv", ["audit", "--expect-zips", "6"]), redirect_stdout(StringIO()):
            self.assertEqual(audit.main(), 1)
        with patch.object(audit.Audit, "index", side_effect=OSError(MARKER)), \
                patch.object(audit.sys, "argv", ["audit"]):
            self.assertEqual(audit.main(), 2)
        self.assertNotIn(MARKER, self.log.getvalue())


if __name__ == "__main__":
    unittest.main()
