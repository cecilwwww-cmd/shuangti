# 开发与发版

请先读[产品范围](PRODUCT.md)、[接口约定](server/CONTRACT.md)和[第三方说明](THIRD_PARTY.md)。开发只需干净的源码、测试环境和虚构资料。不要从真实 Obsidian 仓库复制文件。

## 目录

| 路径 | 用途 |
| --- | --- |
| `public/` | 登录、工作台、任务、通知，以及三种主题 |
| `public/learning/` | 教学档案、ClassIn 归档、讲评、讲义、答疑、测评 |
| `public/admin/` | 账号、学期、班级、分工、审计与备份 |
| `server/` | 单机构 API、角色权限、SQLite 和增量通知 |
| `plugin/` | Obsidian 桌面宿主、便携启动入口与设置 |
| `manual/` | 下载页、使用说明、公开演示截图 |
| `deploy/` | 机构部署与升级说明 |
| `tests/`、`tools/` | 回归、性能试验、打包与发布检查 |

## 本地开发

使用 Node.js 24.15.0 至 24.x，Python 3.11 或更高版本和 Git。启动服务和单元测试不需要安装 npm 包。演示服务只监听本机，使用独立的 `data/demo/`。请勿在演示模式下使用真实资料。

```sh
npm run demo
```

在另一个终端里执行基础检查。

```sh
npm test
python -B -m unittest discover -s tests -p "audit*.py"
node tests/pilot.cjs
```

浏览器测试额外需要 Playwright 和本机 Chromium、Chrome 或 Edge。可在开发目录运行 `npm install --no-save --package-lock=false playwright`。浏览器可执行文件如不在默认位置，设置 `ST_BROWSER` 和 `CHROMIUM_PATH` 指向同一文件。测试使用隔离的临时数据库。AI 回调使用模拟结果。

```sh
npm run smoke
node tests/onboarding.cjs
node tests/assignment.cjs
node tests/practice.cjs
node tests/three-roles.cjs
node tests/manual-browser.cjs manual --require-images
```

## 更新手册插图

请在有中文字体的测试机上使用内置虚构班。下面的命令会覆盖图片。核对浅色和夜间各十一张，尤其注意窗口提示、个人路径、剪贴板信息、姓名与作答原图。只接受脚本生成的示例数据。`profile.png` 和 `profile-night.png` 的内容经逐张复核后，才可相应更新发行检查工具里的精确摘要。

```sh
node tests/flow.cjs --images
node tests/manual-learning.cjs --images
# 设置 ST_ASSIGN_SHOTS 指向临时目录，再用以下命令生成 assignment-team 和 assignment-team-night
node tests/assignment.cjs
# 确认两张图片仅含虚构资料后，分别保存为 manual/images/assignment.png、assignment-night.png
node tests/manual-release.cjs manual --images-only --require-images
```

## 怎样让每位老师收到新版本

每次新增功能、上线新板块或修复问题，都发布比上一版高的版本号。只改网页或推送源码不会触发版本提醒。

1. 同时修改 `package.json`、`plugin/manifest.json` 和 `public/base.js` 中的版本。运行 `node tests/manual-release.cjs manual --images-only --require-images` 刷新离线版本号。按时间倒序在 `manual/history.js` 首位添加北京时间的日期和分类条目，再同步 `CHANGELOG.md` 中的日期、条目和下载说明。教师端显示前 6 条，手册保留全部。`node tools/history.cjs` 校验顺序与版本，并输出供 GitHub Release 使用的说明。
2. 走完下面的验证，保留旧 Git 标签。用新标签发布 Release，上传下载目录里的 6 个 ZIP、教师端和主控台各 1 个 `.stupdate`、PDF 和 SHA256SUMS.txt。发布后把这一次的 `dist/site` 部署到 `gh-pages`，其 `updates.json` 自动携带新的校验值。两条查询路径都可独立提示新版本。
3. 无需向老师逐个发送地址。用上一版演示库验证有提示、点更新、自动载入、重新登录，核对原始图片与最近任务。仅验证过的运行时才能安装增量包。更换运行时须另外发布完整包并说明迁移路径。

更新包只含发行清单中的双提程序，下载地址固定为本仓库的 Release。`.shuangti`、`data.json`、`runtime`、`flavor.json`、Copilot、OpenCode 可执行文件与个人笔记都不进入替换列表。教师端首次使用 OpenCode 时核验本机组件，只有缺少匹配版本才联网获取，部分较早的 x64 电脑需要兼容版。

上一版程序和回退记录在插件目录的 `.updates`。升级前数据库快照位于数据目录的 `backups`，以 `upgrade-` 开头。遇到手动恢复提示，请停止使用该库，另存原目录并在空目录验证[恢复步骤](deploy/README.md)。

## 发行步骤

在已审查的 Git 检出目录构建。版本以 `package.json` 和 `plugin/manifest.json` 为准，二者必须一致。手册链接、校验值和版本记录也需一起更新。

1. 查看工作区和 Git 索引，确认没有个人配置、原始聊天、学生图、数据库或密钥。通过所有测试。`tools/audit-release.py` 检查索引和发行包，仍需人工检查提交历史与 PDF。
2. 创建六个 Obsidian 压缩包，以及各自独立的教师端和主控台更新程序。第一次下载固定版本的 Node.js、Copilot、OpenCode 和所需源码，保存到本机被忽略的 `.cache/`。核对教师端随附的 OpenCode 与目标系统、芯片一致，主控台不带助手。
   - 已有完整且通过校验的缓存，可在 `tools/package.py` 后加 `--offline`。
   - 自定义缓存时，打包与核对命令使用相同的参数。`--runtime-cache` 指向 Node.js 和 Copilot 缓存，`--opencode-cache` 单独指向 OpenCode 压缩包目录，默认是 `.cache/opencode/`。
3. 从同一份说明书生成 PDF、离线手册和静态站，核对全部发行物。示例版本号按当前发行版替换。

```sh
python -B tools/audit-release.py
python -B tools/package.py
python -B tools/audit-release.py --expect-zips 6
node tests/manual-browser.cjs manual --require-images --pdf dist/shuangti-manual-v2.1.3.pdf
npm run site
python -B tools/verify-dist.py
node tools/check-update.cjs
node tests/manual-browser.cjs dist/manual --require-images
node tests/manual-browser.cjs dist/site --require-images
```

4. 在全新目录解压安装包。用独立 Obsidian 配置和虚拟资料检查邀请注册、已有 HTTPS 机构和本机体验。核对联席归档、主讲只读和派任务、组长分配联席、派发普通任务和查看独立反馈、管理员分班。分别检查两端一键更新、同类旧仓库升级和跨类型拦截。用 `node tools/meeting/check.cjs` 验证演示邀请的日期兼容性，并在真实 Obsidian 中从邀请激活走完三角色协作后再退出。按平台记录实机验证情况。
   - 在隔离的 v2.1.0 测试机构按[教师入口部署说明](https://github.com/cecilwwww-cmd/shuangti/tree/v2.1.3/deploy/teacher)开通独立教师加密服务（TCP 443）。验证新教师端粘贴旧版签发的有效正式邀请、设置密码后可进入，新电脑凭机构连接码和原账号密码可登录，均无需手动报设备码。
   - 核对已登记设备仍可使用，主控台新设备仍需技术管理员审批。验证本机联调邀请不能跨电脑使用，连接机构后能改发正式邀请。确认旧客户端的更新提示和新版重试流程。
   - 分别用联席、主讲和组长从顶部及设置打开「智能助手」。核对本机 Copilot 对话和首次配置 DeepSeek 或 Gemini API 密钥的提示。用旧 HTTPS 页面验证命令面板的「打开智能助手」。主控台、主控台教师标签和演练页均不提供入口。打开助手不附带学生资料，主讲仍只读档案。
   - 在米色、海蓝和夜间主题下核对新任务和消息红点、同批提示音只响一次、查看后清除对应红点。检查刷新和重新登录不重响。分别记录后台窗口在 Windows 任务栏和 macOS 程序坞的表现，宿主不支持或禁止声音时仍应显示工作台红点。
   - 在主控台「学生分配 → 导入打星星榜」核对班级、老师账号、跟课分工和重复行。用虚构迁移包验证「从旧档案建班」只补建正式学期、无主讲班级和名单，不写入实验期或上传图片，再用接收学生的组长账号到教师端「学生档案 → 导入旧档案」核对同名学生、未匹配名单与重复导入。联席和组长仅可补录本人负责的在读学生。检查取消预览、升级旧库和重试后原档案仍在，旧机构服务不写入不支持的分工字段。
   - 用虚构名单分别演练共同主讲、双联席共带和历史交接。确认原机构服务只允许单人分工，更新到 v2.2.0 后仍需明确授权。验收两位主讲各自的只读范围、共带只建一份档案、批量选择保留例外、交接后原联席不能继续访问该生档案。正式教师连接应拒绝主控台页面、名单导入及管理接口。
   - 在升级后的测试仓库分别验证沿用自选代理、核验已有 OpenCode 和缺失时按设备下载。检查取消配置、下载失败或停用 Copilot 后仍能正常教学。用模拟数据验证流程，不把个人密钥写入测试、截图或发行物。
5. `dist/downloads/` 为发布附件。`dist/site/` 可独立发布到静态托管。离线阅读时保持 `dist/manual/` 与 `dist/downloads/` 相邻。不要发布缓存、正在使用的仓库或服务数据，不要将机构的登录入口填进公共站点。
6. 在发布草稿中比对附件大小、SHA-256 和标签。公开后用未登录的浏览器检查下载页、两类仓库和 PDF，确认当前版本不会被提示重复升级。

## 提交问题

可以写下操作系统、Obsidian 版本、双提版本、身份和复现步骤。使用演示班重现后再提供截图。涉及账号、凭据、个人信息或安全问题，请联系机构管理员走私下渠道，勿在公开问题区上传日志、机构连接码、设备码、完整邀请或学生原图。
