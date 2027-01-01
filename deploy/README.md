# 双提同步版 · 一台 Linux 主机，多台电脑

老师在浏览器打开同一个学校网址。Caddy 处理 HTTPS，转给本机唯一的 Node 进程。数据和原图存在主机的本地磁盘。**官网、试用包与演示库保持独立，不接入正式库。**

以下是自建参考，已对照源码做静态检查。尚未在 Linux 上运行，也未验证证书、跨机同步或灾备还原。上线前用虚构资料演练。

## 1. 准备一台专用主机

- 使用 systemd、Caddy 2 和 `/usr/bin/node`，版本 **24.15.0 至 24.x**。程序使用 [Node 内置 SQLite](https://nodejs.org/download/release/v24.15.0/docs/api/sqlite.html)，无需另装数据库或执行 `npm install`。
- 将 `sync.example.org` 换为机构专用域名，包括 [Caddyfile](Caddyfile)、[服务文件](shuangti.service) 和下文命令。DNS 指向主机，允许 Caddy 使用 TCP 80、443 并持久保存证书，详见[自动 HTTPS](https://caddyserver.com/docs/automatic-https)。不要对外开放 4317。
- 命令在全新专用主机上用 root 的 Bash 执行，起点为可信的同步版源码根目录。逐段核对，出错即停。若已有其他站点，仅合并站点块，跳过覆盖 Caddyfile 的命令。

```bash
/usr/bin/node --version
useradd --system --user-group --no-create-home --shell /usr/sbin/nologin shuangti
install -d -o root -g shuangti -m 0750 /opt/shuangti /var/lib/shuangti
mkdir /opt/shuangti/v1
cp -R server public manual package.json /opt/shuangti/v1/
chown -R root:shuangti /opt/shuangti/v1
chmod -R u=rwX,g=rX,o= /opt/shuangti/v1
ln -s v1 /opt/shuangti/current
install -d -o shuangti -g shuangti -m 0700 /var/lib/shuangti/data-1
ln -s data-1 /var/lib/shuangti/live
```

## 2. 接通网址

```bash
install -m 0644 deploy/shuangti.service /etc/systemd/system/shuangti.service
systemd-analyze verify /etc/systemd/system/shuangti.service
systemctl daemon-reload
install -b -m 0644 deploy/Caddyfile /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile &&
  systemctl enable caddy && systemctl reload-or-restart caddy
```

[Caddy 反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)会保留原 Host，立即转发事件流。若还有外层网关，关闭 `/api/events` 缓冲，空闲超时应超过 20 秒，允许 `/api/records` 的 15 MiB 请求体。不要记录请求正文、Cookie、开通码或密钥。

## 3. 首次开通管理员

使用**不录屏、不记录终端输出**的私密控制台。不要重定向或使用 `tee`。先以前台方式运行，保留这个窗口。

```bash
umask 077
runuser -u shuangti -- env -i ST_PUBLIC_URL=https://sync.example.org \
  /usr/bin/node /opt/shuangti/current/server/index.cjs --data-dir /var/lib/shuangti/live
```

1. 管理员本人打开 `https://sync.example.org/admin/`，确认 HTTPS 正常，用 `admin` 和终端显示的一次性开通码激活，设置 10–128 位独立密码。码在 48 小时内有效。密码只在网页输入。
2. 登录成功后按 Ctrl+C，等进程退出。运行 `systemctl enable --now shuangti`。服务以普通用户运行，启动前检查已有库，丢弃标准输出，错误写入系统日志。有关设置见 [systemd.service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) 和 [systemd.exec](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)。
3. 少数情况下，开通码丢失、过期或管理员忘记密码，先停服，再在同样的私密终端执行下列命令。**旧密码、旧码和管理员会话立即失效**。服务重启后用新码重新开通。

```bash
systemctl stop shuangti &&
  runuser -u shuangti -- env -i /usr/bin/node /opt/shuangti/current/server/index.cjs \
    --reset-admin --data-dir /var/lib/shuangti/live &&
  systemctl start shuangti
```

本例关闭 AI，无需密钥。不要把密码、开通码或 API 密钥写入命令、配置文件、仓库或日志。

## 4. 两台电脑核验

```bash
systemctl is-active shuangti
ss -ltn 'sport = :4317'
curl -fsS https://sync.example.org/api/health
curl -fsS https://sync.example.org/api/config
```

应为 `active`，只监听 `127.0.0.1:4317`。检查 `app` 为 `shuangti`、`demo` 为 `false`、`accounts` 为 `[]`、`aiEnabled` 为 `false`。出现 403 时先核对域名与 Host。

在主控台建虚构学期、主讲、联席、班级和学生，完成分配。两台电脑分别在同一网址的 `/` 登录两位老师。联席给该学生加一条带图记录，主讲应能自动看到记录并打开原图。重登后复核。

## 5. 备份、停服与换版

- 主控台进入「备份与操作记录」→「创建快照」。在 `/var/lib/shuangti/live/production/backups/` 找到对应的完整 `.sqlite` 文件。跳过 `.part`，不要单拷运行中的主库。每日按 UTC 自动备份，保留最近 14 份自动快照。手动快照和升级前快照单独留存。
- 将完成的快照加密备份到另一台受控设备，两端用 `sha256sum 文件名` 核对一致。定期做还原演练，检查磁盘余量。快照含账号、全部学期和原图，禁止放在网页、分发包或仓库里。
- 换版前暂停写入，完成手动快照和异机核对。运行 `systemctl stop shuangti`，确认 `systemctl is-active shuangti` 返回 `inactive`。只需重开时执行 `systemctl start shuangti`。
- 换版时在新版源码根目录执行下面一段，保留原程序和数据。以后每次选未用过的版本目录。重新做第 4 节核验后再允许写入。

```bash
mkdir /opt/shuangti/v2 &&
  cp -R server public manual package.json /opt/shuangti/v2/ &&
  chown -R root:shuangti /opt/shuangti/v2 &&
  chmod -R u=rwX,g=rX,o= /opt/shuangti/v2 &&
  ln -sfnT v2 /opt/shuangti/current &&
  systemctl start shuangti
```

新版服务首次打开旧库时，会在同一数据目录的 `production/backups/` 下保存一份 `upgrade-…sqlite`。它包含原图和全部学期的业务记录，清除登录会话、未用开通码及重试缓存。每次换版前预留至少一份完整快照和临时文件的空间。快照无法完成时服务停止升级，请检查日志、磁盘和目录权限。保留原有数据目录及服务配置。同版本重启不会重复生成升级快照。

若换版失败，先停服，执行 `ln -sfnT v1 /opt/shuangti/current` 切回原程序。从 v2.1.0-beta.1 升级后，原版本会拒绝打开新版库。按下一节用原版本将换版前快照还原到空目录，核实后切换。原库留存，回退时不会带入快照之后的新记录。

## 6. 先还原到空目录，再切换

先停服并确认已停止。保留原库，记录 `readlink -f /var/lib/shuangti/live` 的结果。将核验过的正式快照解密放到 `/var/lib/shuangti/recover.sqlite`，属主 `shuangti`、权限 `0600`。每次演练都使用新的空目录。

```bash
install -d -o shuangti -g shuangti -m 0700 /var/lib/shuangti/data-2
runuser -u shuangti -- env -i /usr/bin/node /opt/shuangti/current/server/index.cjs \
  --restore /var/lib/shuangti/recover.sqlite --data-dir /var/lib/shuangti/data-2 &&
  runuser -u shuangti -- env -i /usr/bin/node /opt/shuangti/current/server/index.cjs \
    --host 127.0.0.1 --port 14317 --data-dir /var/lib/shuangti/data-2
```

在维护电脑另开终端，运行 `ssh -N -L 127.0.0.1:14317:127.0.0.1:14317 ops@sync.example.org`，将 `ops` 换成有权限的 SSH 账号。打开 `http://127.0.0.1:14317/admin/`，用快照当时的密码核对账号、学期，再用有权限的老师账号核对记录和原图。旧会话、未用开通码和重试缓存不会恢复。

退出登录，按 Ctrl+C 关闭临时服务和隧道。**只做演练时直接启动原服务**。确需恢复时，确认接受快照时间点之后的改动不会带入，再执行下列命令，按第 4 节复核。若核验失败，停服后把 `live` 指回记录的原目录。

```bash
ln -sfnT data-2 /var/lib/shuangti/live && systemctl start shuangti
```


## 已安装 2.1.0-beta.2 私有同步服务的升级

v2.1.1 为桌面端更新，已运行 v2.1.0 的服务端无需再升级。仅限按原版路径安装的 Ubuntu 24.04 服务器。请先备份，查阅[升级说明](https://github.com/cecilwwww-cmd/shuangti/tree/v2.1.0/deploy/upgrade)，使用 [v2.1.0 发布页](https://github.com/cecilwwww-cmd/shuangti/releases/tag/v2.1.0)的服务端包。自行构建时，请单独检出 `v2.1.0` 标签的完整源代码，在该版根目录执行 `python -B deploy/upgrade/build.py`，再加 `--check` 核验副本。构建结果和摘要在 `dist/server/`。如有上版源码，可将 `ST_BETA2_SOURCE` 指向单独检出的上版目录，运行 `python -B deploy/upgrade/test.py` 做隔离测试。请勿给新主机直接套用升级命令。
