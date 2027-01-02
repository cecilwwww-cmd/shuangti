#!/usr/bin/env python3
"""Offline, read-only release check. Run after staging, then again with --expect-zips 6.

Only the Git index and explicitly requested release ZIPs are in scope.
Review names, screenshot contents, third-party provenance and Git history separately.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import unicodedata
from urllib.parse import unquote
import zipfile
import zlib


ROOT = Path(__file__).resolve().parents[1]
LIMIT = 8 * 1024 * 1024
VAULTS = {"双提教师端", "双提主控台"}
PLUGIN = ".obsidian/plugins/shuangti-sync/"
COPILOT = ".obsidian/plugins/copilot/"
ASSISTANT = {"opencode", "opencode.exe", "opencode-LICENSE.txt"}
DEFAULTS = {".obsidian/app.json", ".obsidian/community-plugins.json", ".obsidian/workspace.json"}
VENDOR = re.compile(
    r"public/vendor/(?:katex\.min\.(?:css|js)|lucide\.min\.js|(?:KATEX|LUCIDE)-LICENSE\.txt"
    r"|fonts/KaTeX_[A-Za-z0-9]+-[A-Za-z]+\.woff2)"
)
IMAGE = re.compile(r"manual/images/[a-z][a-z0-9-]*\.png")
# Exact repository paths after archive_source resolves the plugin prefix.
# Only the filename rule is waived. Apply every content check below.
ROSTER_PROGRAM = {
    "public/admin/roster-model.js", "public/admin/roster-ui.js",
    "public/admin/roster-submit.js", "public/admin/roster.css",
}
ROSTER_TESTS = {
    "tests/roster-model.test.mjs", "tests/roster-ui.mjs", "tests/roster-submit.test.mjs",
}
FORBIDDEN = re.compile(
    r"(?:^|/)(?:\.git|\.obsidian|\.ssh|\.aws|\.vscode|\.idea|node_modules|data|storage|"
    r"uploads?|backups?|exports?|snapshots?|vault|private|logs?|dist|downloads|coverage|"
    r"test-results|学生资料|黑板收集|作业收集)(?:/|$)"
    r"|(?:^|/)(?:\.envrc|\.env(?!\.example$)|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials?|"
    r"secrets?|settings|workspace(?:-mobile)?|data|sessions?|students?|accounts?|"
    r"users?|snapshot|backup|production|config(?!\.example\.)|contacts?|profiles?|\.cache)(?:$|[.-](?![cm]?js$))"
    r"|(?:^|/)roster"
    r"|\.local(?:\.|$)|(?:名单|通讯录|花名册|成绩单|学员资料|学生档案|家长群|微信聊天)"
    r"|\.(?:sqlite\w*|db\d*|sql|dump|bak|orig|old|log|session|pid|har|jsonl|ndjson|"
    r"pem|key|crt|cer|pfx|p12|ppk|jks|kdbx|csv|tsv|xls\w*|doc\w*|ppt\w*|pdf|"
    r"asar|zip|7z|rar|tar|gz|tgz|bz2|xz|exe|dll|dylib|so|node|pyc)(?:$|[.-])",
    re.I,
)

# Avoid personal-name dictionaries. Look for structured records and identifiers.
SIGNS = {
    "private key or access token": re.compile(
        r"-----BEGIN (?:[\w ]+ )?PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|"
        r"glpat-|AIza)[a-zA-Z0-9_-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}"
        r"|eyJ[\w-]{8,}\.[\w-]{10,}\.[\w-]{10,}|\b[Bb]earer +[\w.+/=-]{16,}"
        r"|[a-zA-Z][\w+.-]{0,20}://[^\s/@]+@"
    ),
    "personal path": re.compile(
        r"(?<![\w./])(?:file://(?=/[a-z]:/|/(?:Users|home)/)|[a-z]:/+(?!/)|/(?:Users|home)/[^/\s]+|/(?:root)/|(?<!:)//+[\w.-]+/+[\w$. -]+/+)"
        r"(?!Program Files(?: \(x86\))?/|Windows/|st-(?:data|check)\b|backup/+snapshot\.sqlite\b)"
        r"|(?:学生资料|学生档案|黑板收集|作业收集)/", re.I
    ),
    "private network": re.compile(
        r"(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254)"
        r"\.\d{1,3}\.\d{1,3}(?![\d.])"
        r"|(?:https?|wss?)://(?:[\w.-]+\.(?:lan|local|internal|corp|home)\b|"
        r"\[(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):|"
        r"(?!localhost\b)[a-z][\w-]*(?=[:/\s'\"\x60?#]|$))", re.I
    ),
    "personal contact or ID": re.compile(
        r"(?<!\d)(?:1[3-9]\d{9}|[1-9]\d{5}(?:19|20)\d{2}[01]\d[0-3]\d\d{3}[\dXx])(?!\d)"
        r"|[\w.+-]{1,64}@(?!(?:[\w-]+\.)*(?:example\.(?:org|net|com)|example|test|invalid)\b)"
        r"[a-z0-9.-]+\.[a-z]{2,}\b", re.I
    ),
    "possible personal record": re.compile(
        r"(?:学生姓名|家长姓名|监护人|家庭住址|学生电话|家长手机|紧急联系人|身份证号?|家长电话|微信号|联系电话|"
        r"studentName|guardianName|realName|homeAddress|idCard|phoneNumber)"
        r"""["']?\s*[:=：]\s*["']?(?!示例|虚构|测试)[\u3400-\u9fff\d]{2,}"""
        r"""|["'](?:students|users|sessions|attachments|passwordHash)["']\s*:\s*(?:\[\s*\{|["'][^"']{20})""",
        re.I
    ),
}
LITERAL = re.compile(
    r"""(?<![\w-])(?:[\w-]{0,40}(?:password|passwd|passphrase|api[_-]?key|ai_key|secret(?:[_-]?key)?|[_-]token|access[_-]?token|"""
    r"""refresh[_-]?token)|token|密码|口令|密钥|邀请码|开通码)["']?\s*[:=：]\s*"""
    r"""(?:["'\x60]([^"'\x60\r\n]{1,512})["'\x60]|([a-z0-9_+./=-]{1,512})(?=[\s;&]|$))""",
    re.I
)


ACCOUNT = re.compile(
    r"""(?<!\w)(?:username|loginName|accountName|账号)["']?\s*[:=：]\s*["']([^"']{2,64})["']""", re.I
)


def inspect_text(path, text):
    for line_no, line in enumerate(text.splitlines(), 1):
        line = unquote(line).replace("\\/", "/").replace("\\", "/")
        for reason, pattern in SIGNS.items():
            if pattern.search(line):
                yield line_no, reason
        if not path.startswith("tests/"):
            for account in ACCOUNT.findall(line):
                if account.lower() not in ("admin", "demo", "example"):
                    yield line_no, "literal account"
        for match in LITERAL.finditer(line):
            value = match[1] or match[2]
            if value in ("更换密码", "Demo-Winter42") or value.startswith(("$" + "{", "<")):
                continue
            if path.startswith("tests/") and re.search(r"\b(?:fictional|example|unit-test-only)\b", value, re.I):
                continue
            if (match[2] and path.endswith((".js", ".cjs", ".mjs", ".py"))
                    and all(part.isidentifier() for part in value.split("."))):
                continue
            yield line_no, "literal credential"


def archive_source(name, vault):
    """Return repository path, empty for exact third-party exceptions, None for unexpected entries."""
    if name in DEFAULTS or name == "00 从这里开始.md":
        return name
    if vault == "双提教师端" and name.startswith(COPILOT):
        if name[len(COPILOT):] in {"main.js", "manifest.json", "styles.css", "source.zip", "LICENSE"}:
            return ""
    if name.startswith(PLUGIN):
        rel = name[len(PLUGIN):]
        if rel in {"runtime/node", "runtime/node.exe", "runtime/LICENSE"}:
            return ""
        if rel in {"main.js", "manifest.json", "styles.css", "start.cjs", "upgrade.cjs", "updates.cjs", "program.json", "flavor.json"}:
            return "plugin/" + rel
        if rel.startswith(("server/", "manual/", "public/")) or rel in {"LICENSE", "THIRD_PARTY.md"}:
            return rel
    return None


def invalid_path(name):
    return "\\" in name or ":" in name or any(
        not part or part.endswith((".", " ")) or not part.isprintable() for part in name.split("/")
    )


def location(kind, number, name):
    # Don't echo user-controlled filenames with secrets or personal identifiers.
    safe = (re.fullmatch(r"[a-zA-Z0-9_./-]{1,160}", name) and not re.search(
        r"\d{7}|[\w-]{24}|secret|token|password|api[_-]?key", name, re.I))
    return f"{kind} #{number}" + (f" ({name})" if safe and not any(inspect_text("", name)) else "")


class Audit:
    def __init__(self):
        self.issues = 0
        self.images = {}
        self.files = 0
        self.index_paths = None
        self.assistant = {}

    def flag(self, where, reason):
        self.issues += 1
        if self.issues <= 50:
            print(f"{where} - {reason}", file=sys.stderr)

    def check(self, path, where, read, packaged=False):
        if (packaged and self.index_paths is not None and path.startswith(("server/", "manual/", "public/"))
                and path not in self.index_paths):
            return self.flag(where, "package file absent from Git index")
        if not path or VENDOR.fullmatch(path):
            return
        # This is the reviewed demo diagram in the user guide. Keep the general
        # ban on profile files, including any future replacement of this image.
        approved = {
            "manual/images/profile.png": "edf30dcbbc30b107af57e1bcde824bd9307f94dfb3207ac25aed717e612e9987",
            "manual/images/profile-night.png": "91812179c59074c27cbcb226e9f7477b6f4a0dc4a9206d5e6234ed26eeabb7e1",
        }
        payload = read() if path in approved else None
        demo_diagram = payload is not None and hashlib.sha256(payload).hexdigest() == approved[path]
        roster_source = path in ROSTER_PROGRAM or (not packaged and path in ROSTER_TESTS)
        if not (packaged and path in DEFAULTS) and not demo_diagram and not roster_source and FORBIDDEN.search(path):
            return self.flag(where, "sensitive file or directory")
        if invalid_path(path) or any(inspect_text("", path)):
            return self.flag(where, "unsafe file name")
        data = read() if payload is None else payload
        if len(data) > LIMIT:
            return self.flag(where, "oversized file")
        self.files += 1
        if IMAGE.fullmatch(path) and data.startswith(b"\x89PNG\r\n\x1a\n"):
            digest = hashlib.sha256(data).digest()
            if packaged and self.images.get(path) != digest:
                self.flag(where, "image differs from staged manual")
            elif not packaged:
                self.images[path] = digest
            return
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            return self.flag(where, "unexpected binary or non-UTF-8")
        if "\0" in text:
            return self.flag(where, "unexpected binary data")
        for number, reason in inspect_text(path, text):
            self.flag(f"{where}:{number}", reason)
        # Only the staged files can authorize a teacher runtime. Never trust a
        # manifest supplied by the archive being checked, or read the worktree.
        if not packaged and path == "public/opencode-license.txt":
            self.assistant["opencode-LICENSE.txt"] = {(len(data), hashlib.sha256(data).hexdigest())}
        if not packaged and path == "server/assistant-assets.cjs":
            try:
                assets = json.loads(text.strip().removeprefix("module.exports = ").removesuffix(";"))["platforms"]
                for key in ("windows-x64-baseline", "darwin-arm64", "darwin-x64-baseline"):
                    name = "opencode.exe" if key.startswith("windows") else "opencode"
                    item = assets[key]
                    self.assistant.setdefault(name, set()).add((item["binaryBytes"], item["binarySha256"]))
            except (ValueError, KeyError, TypeError):
                self.flag(where, "invalid OpenCode manifest")
        if path.endswith(".json"):
            try:
                obj = json.loads(text)
            except ValueError:
                return self.flag(where, "invalid JSON")
            if isinstance(obj, dict) and any(obj.get(k) for k in (
                "students", "users", "contacts", "phoneNumber", "guardianName", "passwordHash", "sessions"
            )):
                self.flag(where, "possible personal snapshot")
            if "\\u" in text:
                for _, reason in inspect_text(path, json.dumps(obj, ensure_ascii=False)):
                    self.flag(where, reason)
            if path in DEFAULTS:
                if path.endswith("community-plugins.json"):
                    if not isinstance(obj, list) or any(v not in ("copilot", "shuangti-sync") for v in obj):
                        self.flag(where, "unexpected enabled plugin")
                elif not isinstance(obj, dict) or obj.get("lastOpenFiles") not in (None, [], ["00 从这里开始.md"]):
                    self.flag(where, "unexpected vault state")

    def index(self):
        # Never open worktree paths, including partially staged, deleted or untracked files.
        self.index_paths = set()
        env = {**os.environ, "GIT_NO_LAZY_FETCH": "1", "GIT_NO_REPLACE_OBJECTS": "1"}
        kwargs = dict(cwd=ROOT, stderr=subprocess.DEVNULL, env=env)
        listing = subprocess.check_output(["git", "ls-files", "--stage", "-z"], **kwargs)
        if not listing:
            raise ValueError("empty index")
        with subprocess.Popen(["git", "cat-file", "--batch"], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, **kwargs) as git:
            try:
                for n, item in enumerate(listing.rstrip(b"\0").split(b"\0"), 1):
                    head, raw = item.split(b"\t", 1)
                    mode, oid, stage = head.split()
                    path = raw.decode("utf-8")
                    where = location("index", n, path)
                    if stage != b"0" or mode not in (b"100644", b"100755"):
                        self.flag(where, "conflict, link or submodule")
                        continue

                    def read():
                        git.stdin.write(oid + b"\n")
                        git.stdin.flush()
                        obj, kind, size = git.stdout.readline().split()
                        if obj != oid or kind != b"blob" or not 0 <= int(size) <= LIMIT:
                            self.flag(where, "invalid or oversized Git object")
                            raise ValueError("invalid blob")
                        data = git.stdout.read(int(size))
                        if len(data) != int(size) or git.stdout.read(1) != b"\n":
                            raise ValueError("truncated blob")
                        return data

                    self.index_paths.add(path)
                    self.check(path, where, read)
                git.stdin.close()
                if git.wait():
                    raise ValueError("cat-file failed")
            finally:
                if git.poll() is None:
                    git.kill()

    def archive(self, source, label):
        seen, roots = set(), set()
        assistant = set()
        manifest = False
        with zipfile.ZipFile(source) as archive:
            for n, info in enumerate(archive.infolist(), 1):
                name = info.orig_filename.removesuffix("/")
                vault, _, rel = name.partition("/")
                roots.add(vault)
                key = unicodedata.normalize("NFC", name).casefold()
                where = location(label, n, rel.removeprefix(PLUGIN))
                if (invalid_path(name) or key in seen or vault not in VAULTS or info.flag_bits & 1
                        or stat.S_IFMT(info.external_attr >> 16) not in (0, stat.S_IFREG, stat.S_IFDIR)):
                    self.flag(where, "unsafe ZIP entry")
                    continue
                seen.add(key)
                if info.is_dir():
                    if info.file_size:
                        self.flag(where, "unexpected folder content")
                    continue
                manifest |= rel == PLUGIN + "manifest.json"
                if vault == "双提教师端" and rel.startswith(PLUGIN + "runtime/"):
                    runtime = rel.removeprefix(PLUGIN + "runtime/")
                    if runtime in ASSISTANT:
                        assistant.add(runtime)
                        mode = 0o100644 if runtime == "opencode-LICENSE.txt" else 0o100755
                        pins = self.assistant.get(runtime, set())
                        if (info.external_attr >> 16 != mode or not 0 < info.file_size <= 320 * 1024 * 1024
                                or not any(size == info.file_size for size, _ in pins)):
                            self.flag(where, "unexpected OpenCode file, size or mode")
                            continue
                        with archive.open(info) as stream:
                            digest = hashlib.file_digest(stream, "sha256").hexdigest()
                        if (info.file_size, digest) not in pins:
                            self.flag(where, "OpenCode file differs from staged release")
                        continue
                path = archive_source(rel, vault)
                if path is None:
                    self.flag(where, "unexpected package entry")
                elif path and info.file_size > LIMIT:
                    self.flag(where, "oversized ZIP entry")
                else:
                    self.check(path, where, lambda: archive.read(info), packaged=True)
        if len(roots) != 1 or not manifest:
            self.flag(label, "expected one vault with a plugin manifest")
        if "双提教师端" in roots and self.assistant and (len(assistant) != 2 or "opencode-LICENSE.txt" not in assistant):
            self.flag(label, "expected one OpenCode binary and its license")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zips", action="store_true", help="also check dist/downloads/*.zip")
    parser.add_argument("--expect-zips", type=int, help="check ZIPs and require this many packages")
    args = parser.parse_args()
    audit = Audit()
    count = 0
    try:
        audit.index()
        if args.zips or args.expect_zips is not None:
            folder = ROOT / "dist" / "downloads"
            for item in (folder.parent, folder):
                if item.is_symlink() or getattr(item, "is_junction", lambda: False)():
                    raise ValueError("linked folder")
            for path in sorted(folder.glob("*.zip")):
                count += 1
                if path.is_symlink() or not path.is_file():
                    raise ValueError("linked archive")
                audit.archive(path, location("zip", count, path.name))
            if not count or args.expect_zips not in (None, count):
                audit.flag("dist/downloads", "missing or unexpected ZIP count")
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, zipfile.BadZipFile,
            EOFError, zlib.error):
        print("Audit incomplete. Check Git index and ZIP integrity.", file=sys.stderr)
        return 2
    print(f"Checked {audit.files} first-party files, {count} ZIP(s). Findings: {audit.issues}.")
    return int(bool(audit.issues))


if __name__ == "__main__":
    sys.exit(main())
