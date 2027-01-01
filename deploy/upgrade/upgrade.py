#!/usr/bin/env python3
"""Install a verified official release over the existing 2.1.0-beta.2 Linux service.

No network access except read-only loopback health probes. No first installation,
credential reset, new account, new firewall rule, package manager or boot hook.
"""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import stat
import subprocess
import sys
import time

OLD = "2.1.0-beta.2"
NEW = "2.1.0"
UNIT = "shuangti.service"
USER = "shuangti"
LABEL = "ST-SERVER-READY  双提服务已升级至 2.1.0，组长、主讲、联席均已就绪。"
ROLLBACK = "python3 -IB /opt/shuangti/v2.1.0/upgrade.py rollback"
PATH = "/usr/sbin:/usr/bin:/sbin:/bin"


def announce(line, *, file=None, flush=True):
    # The terminal may disconnect during a deployment. Never let a broken
    # progress message interrupt a commit or its rollback.
    try:
        print(line, file=file, flush=flush)
    except (OSError, UnicodeError, ValueError):
        pass


class Failure(RuntimeError):
    pass


def need(condition, message):
    if not condition:
        raise Failure(message)


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check_path(path, folder=False):
    st = path.lstat()
    valid = stat.S_ISDIR(st.st_mode) if folder else stat.S_ISREG(st.st_mode)
    if os.name == "posix":
        valid = valid and st.st_uid == 0 and not (st.st_mode & 0o022)
    need(valid, "程序路径或所有权与原安装不符。")


def sync_folder(path):
    if os.name == "posix":
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def journal(path, state):
    data = json.dumps(state, sort_keys=True).encode()
    part = path.with_name(".new-" + secrets.token_hex(8))
    with os.fdopen(os.open(part, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    os.replace(part, path)
    sync_folder(path.parent)


def run(argv, label, timeout=150):
    try:
        return subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              check=True, timeout=timeout, env={"PATH": PATH, "LC_ALL": "C.UTF-8"},
                              encoding="utf-8").stdout.strip()
    except (OSError, subprocess.SubprocessError, UnicodeError):
        raise Failure(label) from None


def probe(port, version):
    """Talk only to the local server. Do not follow redirects or use proxy settings."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    try:
        for route in ("health", "config"):
            conn.request("GET", "/api/" + route)
            result = conn.getresponse()
            data = json.loads(result.read(32768))
            if result.status != 200 or data.get("app") != "shuangti" or data.get("demo") is not False:
                return False
            if route == "config":
                if data.get("accounts") != []:
                    return False
                if version == NEW:
                    return set(data.get("roles", [])) >= {"assistant", "lead", "leader", "admin"}
                return "leader" not in data.get("roles", [])
    except (OSError, http.client.HTTPException, ValueError, TypeError, AttributeError):
        return False
    finally:
        conn.close()
    return False


def bundle(folder):
    check_path(folder, folder=True)
    check_path(folder / "files.json")
    manifest = json.loads((folder / "files.json").read_bytes())
    need(manifest.get("from") == OLD and manifest.get("to") == NEW, "升级对象不符。")
    paths = manifest.get("files", {})
    need(isinstance(paths, dict) and 8 < len(paths) < 600, "文件清单无效。")
    required = {"upgrade.py", "check.cjs", "README.md", "app/package.json", "app/server/index.cjs",
                "app/server/db.cjs", "app/public/index.html", "app/public/assignment.js",
                "app/public/admin/index.html", "app/manual/index.html"}
    need(required <= paths.keys(), "升级包缺少文件。")
    for rel, digest in paths.items():
        need(rel in {"upgrade.py", "check.cjs", "README.md"} or re.fullmatch(
            r"app/(?:package\.json|LICENSE|THIRD_PARTY\.md|server/[a-z][a-z-]*\.cjs|"
            r"(?:public|manual)/(?:[a-z]+/){0,2}[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\."
            r"(?:js|css|html|svg|woff2|png|txt))", rel), "清单含有不受支持的路径。")
        source = folder / rel
        parent = source.parent
        while parent != folder:
            check_path(parent, folder=True)
            parent = parent.parent
        check_path(source)
        need(0 < source.stat().st_size <= 8388608 and sha(source) == digest, "升级包校验不通过。")
    return paths


class Install:
    def __init__(self, prefix, store):
        self.prefix = prefix
        self.store = store
        self.old = prefix / ("v" + OLD)
        self.new = prefix / ("v" + NEW)
        self.current = prefix / "current"
        self.live = store / "live"
        self.original = store / "data-1"
        self.state = prefix / (".upgrade-" + NEW + ".json")

    def target(self, pointer):
        need(pointer.is_symlink() and pointer.lstat().st_uid == 0, "程序或数据库指针异常。")
        ref = os.readlink(pointer)
        need(re.fullmatch(r"[a-zA-Z0-9._-]+", ref) and ref not in (".", ".."), "指针路径异常。")
        return pointer.parent / ref

    def switch(self, pointer, target):
        need(pointer.parent == target.parent and target.is_dir() and not target.is_symlink(), "切换目标无效。")
        tmp = pointer.parent / (".switch-" + secrets.token_hex(8))
        os.symlink(target.name, tmp, target_is_directory=True)
        os.replace(tmp, pointer)
        sync_folder(pointer.parent)

    def verify_host(self):
        import pwd
        need(os.uname().machine == "x86_64" and Path("/run/systemd/system").is_dir(),
             "仅支持已有的 x86_64 Linux systemd 服务。")
        spec = dict(line.split("=", 1) for line in Path("/etc/os-release").read_text().splitlines() if "=" in line)
        need(spec["ID"].strip('"') == "ubuntu" and spec["VERSION_ID"].strip('"') == "24.04",
             "此升级包仅适用于 Ubuntu 24.04。")
        self.uid = pwd.getpwnam(USER).pw_uid
        need(self.uid > 0, "未找到原服务用户。")
        for p in (self.prefix, self.store, self.old, self.old / "bin"):
            check_path(p, folder=True)
        unit = Path("/etc/systemd/system") / UNIT
        check_path(unit)
        for prop, value in (("User", USER), ("WorkingDirectory", str(self.current)), ("FragmentPath", str(unit))):
            need(self.property(prop) == value, "系统服务与原安装不一致。")
        env = self.property("Environment").split()
        need(all(item in env for item in ("ST_HOST=127.0.0.1", "PORT=4317", "ST_DATA_DIR=" + str(self.live))),
             "服务的监听地址或数据目录已调整。")
        for name in ("package.json", "relay.cjs", "invite.cjs", "bin/node"):
            check_path(self.old / name)
        need(json.loads((self.old / "package.json").read_bytes()).get("version") == OLD, "找不到原先的发布版本。")
        version = run(["runuser", "-u", USER, "--", str(self.old / "bin/node"), "-v"], "现有 Node 不可用。")
        need(re.fullmatch(r"v24\.(?:1[5-9]|[2-9][0-9])\.[0-9]+", version), "现有 Node 版本不适配。")

    def property(self, name):
        return run(["systemctl", "show", "-p", name, "--value", UNIT], "无法核验 systemd 服务。")

    def listener(self):
        return run(["ss", "-H", "-ltnp", "sport = :4317"], "无法核验监听地址。")

    def stopped(self):
        need(self.property("MainPID") == "0" and not self.listener(), "未完全停服，已停止切换。")

    def stop(self):
        run(["systemctl", "stop", UNIT], "停止服务未完成。")
        self.stopped()

    def start(self):
        run(["systemctl", "start", UNIT], "服务启动未完成。")

    def health(self, version):
        release = self.new if version == NEW else self.old
        end = time.monotonic() + 90
        while time.monotonic() < end:
            proc = self.property("MainPID")
            listener = self.listener().splitlines()
            if proc.isdigit() and int(proc) > 1 and len(listener) == 1:
                row = listener[0].split()
                need(len(row) >= 5 and row[3] == "127.0.0.1:4317" and "pid=" + proc + "," in listener[0],
                     "本机端口或进程身份不匹配。")
                if probe(4317, version):
                    need((Path("/proc") / proc / "cwd").resolve() == release and self.property("ActiveState") == "active",
                         "程序目录或服务状态不正确。")
                    return
            time.sleep(0.35)
        raise Failure("未通过正式服务状态和身份检查。")

    def clone(self, destination):
        self.stopped()
        need(not os.path.lexists(destination), "副本目录已存在。")
        run(["cp", "-a", "--reflink=auto", "--", str(self.original), str(destination)], "复制档案失败。", timeout=3600)
        sync_folder(self.store)

    def inspect_data(self, target):
        def inspect(path):
            st = path.lstat()
            # data-1 is private to the service. Existing inner files may have
            # been created under another umask but must never be group-writable.
            forbidden = 0o077 if path == target else 0o022
            need(st.st_uid == self.uid and not (st.st_mode & forbidden), "数据目录归属或保护状态异常。")
            if stat.S_ISREG(st.st_mode):
                need(st.st_nlink == 1, "数据区不应有硬链接。")
                return st.st_size
            need(stat.S_ISDIR(st.st_mode), "数据区含有非普通文件。")
            return sum(inspect(child) for child in path.iterdir())
        size = inspect(target)
        db = target / "production/shuangti.sqlite"
        need(db.is_file() and db.stat().st_size > 0, "正式数据库缺失。")
        return size

    def migrate(self, path, mode):
        value = run(["runuser", "-u", USER, "--", "env", "-i", "PATH=" + PATH, "HOME=" + str(self.store),
                     str(self.new / "bin/node"), "--no-warnings", str(self.new / "check.cjs"), mode, str(path)],
                    "核验未通过，未覆盖原库。", timeout=3600)
        need(re.fullmatch(r"[0-9a-f]{64}", value), "核验结果异常。")
        return value

    def stage(self, source):
        files = bundle(source)
        need(json.loads((source / "app/package.json").read_bytes())["version"] == NEW, "程序版本不符。")
        files = {k.removeprefix("app/"): (source / k, v) for k, v in files.items() if k != "README.md"}
        reuse = os.path.lexists(self.new)
        path = self.new if reuse else self.prefix / (".stage-" + secrets.token_hex(8))
        if not reuse:
            path.mkdir(mode=0o755)
        check_path(path, folder=True)
        helpers = ["bin/node", "NODE-LICENSE", "relay.cjs", "invite.cjs", "pilot-health.cjs", "pilot-qa.cjs"]
        for name in helpers:
            original = self.old / name
            check_path(original)
            out = path / name
            if not reuse:
                out.parent.mkdir(mode=0o755, exist_ok=True)
                os.link(original, out)
            check_path(out)
            need(out.samefile(original), "运行组件与原版本不一致。")
        for name, (item, digest) in files.items():
            out = path / name
            if not reuse:
                out.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
                with item.open("rb") as inp, out.open("xb") as dest:
                    shutil.copyfileobj(inp, dest)
                    dest.flush()
                    os.fsync(dest)
            check_path(out)
            need(sha(out) == digest, "文件不符，已保留当前安装。")
        allowed = set(helpers) | set(files)
        for entry in path.rglob("*"):
            check_path(entry, folder=entry.is_dir())
            if entry.is_file():
                need(entry.relative_to(path).as_posix() in allowed, "发布目录含额外文件，已中止。")
            else:
                sync_folder(entry)
        if not reuse:
            sync_folder(path)
            path.rename(self.new)
            sync_folder(self.prefix)

    def read_state(self):
        if not os.path.lexists(self.state):
            return None
        check_path(self.state)
        record = json.loads(self.state.read_bytes())
        need(re.fullmatch(r"data-v2\.1\.0-[a-f0-9]{16}", record["copy"]) and
             record["phase"] in ("prepared", "switching", "active", "reverted"), "升级记录不完整。")
        if record["phase"] in ("switching", "active"):
            need(re.fullmatch(r"[0-9a-f]{64}", record.get("baseline") or ""), "升级记录缺少原始校验值。")
        return record

    def require_original(self, record):
        # Never stop a usable service for a missing, corrupt or replaced rollback target.
        try:
            self.inspect_data(self.original)
            need(self.migrate(self.original, "original") == record["baseline"], "原始档案已变化。")
        except (Failure, OSError, KeyError):
            raise Failure("原始档案缺失、损坏或已变化，已停止回退。请先核对旧库。") from None

    def resume_writes(self, record):
        # The service can accept writes before the final journal entry is durable.
        # Verify both pointers and the same database instance, retaining the pre-write
        # baseline so an ordinary rollback still refuses to discard these writes.
        copy = self.store / record["copy"]
        if self.target(self.current) != self.new or self.target(self.live) != copy:
            return False
        self.inspect_data(self.original)
        self.inspect_data(copy)
        if self.migrate(copy, "resume") == record["baseline"]:
            return False
        self.start()
        self.health(NEW)
        journal(self.state, dict(record, phase="active"))
        announce("检测到新版已有写入，已核验并保留新版。")
        announce(LABEL)
        return True

    def rollback(self, record):
        need(record, "没有找到本次升级的记录。")
        copy = self.store / record["copy"]
        current, live = self.target(self.current), self.target(self.live)
        need(current in (self.old, self.new) and live in (self.original, copy), "版本或目录已变化，停止回退。")
        if record["phase"] == "reverted":
            need(current == self.old and live == self.original, "回退状态与当前服务不一致。")
            self.health(OLD)
            announce("已在原版本，无需再次回退。")
            return
        if current == self.new or live == copy:
            self.require_original(record)
        self.stop()
        if live == copy and current == self.new:
            try:
                self.inspect_data(copy)
                need(self.migrate(copy, "verify") == record["baseline"], "检测到升级后的写入。")
            except Exception:
                # Refuse to discard new work under any circumstances.
                self.start()
                raise Failure("升级后已有写入或无法安全核验。已保留新旧两份数据，不自动覆盖。请先核对差异。")
        if current == self.new:
            self.switch(self.current, self.old)
        if live == copy:
            self.switch(self.live, self.original)
        self.start()
        self.health(OLD)
        journal(self.state, dict(record, phase="reverted"))
        announce("ST-SERVER-RESTORED  已恢复原服务和原始档案。新副本独立保留。", flush=True)

    def apply(self, source):
        state = self.read_state()
        if state and state["phase"] == "active":
            need(self.target(self.current) == self.new and self.target(self.live) == self.store / state["copy"],
                 "已有升级记录，当前服务与记录不一致。")
            self.health(NEW)
            announce(LABEL, flush=True)
            return
        if state and state["phase"] != "reverted":
            if state["phase"] == "switching" and self.resume_writes(state):
                return
            announce("检测到上次升级中断，优先恢复。")
            self.rollback(state)
            raise Failure("原服务已核验。可重新运行一次升级命令。")
        need(self.target(self.current) == self.old and self.target(self.live) == self.original, "仅支持原版 2.1.0-beta.2。")
        announce("[1/4] 检查旧服务、磁盘空间和升级文件", flush=True)
        self.health(OLD)
        size = self.inspect_data(self.original)
        current = sum(p.stat().st_size for p in (self.original / "production").glob("shuangti.sqlite*"))
        need(shutil.disk_usage(self.store).free >= size + current * 4 + 256 * 1024**2,
             "剩余空间不足，原服务继续运行。")
        self.stage(source)
        copy = self.store / ("data-v" + NEW + "-" + secrets.token_hex(8))
        state = {"phase": "prepared", "copy": copy.name}
        journal(self.state, state)
        try:
            announce("[2/4] 暂停服务，保留原库并复制全部数据与备份", flush=True)
            self.stop()
            self.inspect_data(self.original)
            self.clone(copy)
            self.inspect_data(copy)
            announce("[3/4] 仅在副本升级，逐表比对账号、原图、任务与档案", flush=True)
            state["baseline"] = self.migrate(copy, "migrate")
            state["phase"] = "switching"
            journal(self.state, state)
            self.stopped()
            announce("[4/4] 切换新版，核验本机监听和组长能力", flush=True)
            # Switch data first. On interruption the older binary refuses the
            # newer release instead of upgrading the protected original.
            self.switch(self.live, copy)
            self.switch(self.current, self.new)
            self.start()
            self.health(NEW)
            journal(self.state, dict(state, phase="active"))
        except BaseException:
            announce("升级未完成，正在核对并恢复。", file=sys.stderr, flush=True)
            self.rollback(state)
            raise
        announce(LABEL, flush=True)


def main():
    need(sys.platform == "linux" and os.geteuid() == 0, "请使用本机管理员终端。")
    need(sys.argv[1:] in (["apply"], ["rollback"]), "请使用 apply 升级或 rollback 回退。")
    import fcntl
    os.umask(0o022)
    os.chdir("/")
    host = Install(Path("/opt/shuangti"), Path("/var/lib/shuangti"))
    check_path(host.prefix, folder=True)
    with os.fdopen(os.open(host.prefix / ".upgrade.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600), "r+b") as lock:
        try:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Failure("已有升级正在进行，请稍后查看。") from None
        # Phone disconnection must not abort the migration. Shell output may
        # disappear; the next run verifies or recovers the journaled state.
        signal.signal(signal.SIGHUP, signal.SIG_IGN)

        def cancel(*_):
            signal.signal(signal.SIGTERM, signal.SIG_IGN)
            raise KeyboardInterrupt()

        signal.signal(signal.SIGTERM, cancel)
        host.verify_host()
        if sys.argv[1] == "apply":
            host.apply(Path(__file__).resolve().parent)
        else:
            host.rollback(host.read_state())


if __name__ == "__main__":
    try:
        main()
    except (Failure, KeyboardInterrupt, OSError, ValueError, KeyError) as exc:
        announce(str(exc) if isinstance(exc, Failure) else "操作未完成，未删除任何原始数据。", file=sys.stderr)
        announce("如切换中断，请在同一台机器上核验后执行 " + ROLLBACK, file=sys.stderr)
        raise SystemExit(1)
