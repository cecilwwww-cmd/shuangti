# 双提工作台正式版 v2.2.0

[官网](https://cecilwwww-cmd.github.io/shuangti/) · [下载与安装](https://cecilwwww-cmd.github.io/shuangti/download/) · [在线手册](https://cecilwwww-cmd.github.io/shuangti/guide/) · [下载 PDF](https://github.com/cecilwwww-cmd/shuangti/releases/download/v2.2.0/shuangti-manual-v2.2.0.pdf)

2027-01-02（北京时间）

- 【新增】收到新任务或消息时，工作台会亮起红点并轻响一声。切到后台时，支持的系统还会提醒你查看 Obsidian。
- 【新增】主讲老师也能从工作台打开智能助手。学生档案仍按授课班级只读查看。
- 【新增】主控台可以导入打星星榜，先预览班级、老师和学生，核对后备份并导入。
- 【新增】机构服务升级后支持双主讲和两位联席共带。共用一份学生档案，交接和跟课分开处理。
- 【新增】旧档案可带原图、答疑和测评一起交接。在「期末测评」按周查看出勤和跟进记录。
- 【调整】跟课建议按班统计负责人数。偶尔答疑的老师保留原来负责的学生，不会因此获得全班权限。

## 如何更新

先保存工作，等发件箱清空。在原 Obsidian 仓库点「软件更新 → 更新」，按提示重新打开工作台。教师端从 v2.1.0-beta.2 起、主控台从 v2.1.0 起支持直接更新。已激活的账号沿用原密码。请保留原仓库和备份，勿用新安装包覆盖。

## 班级与分工

主控台进入「学生分配 → 导入打星星榜」。只核对一个学期的名单。确认「共同授课」后，两位主讲都能查看本班。确认「共带」后，两位联席都能维护该生的档案。接手学生时请选接手老师，避免继续向原负责人共享。跟课分工可在「班级与主讲」里调整。[查看导入说明](https://cecilwwww-cmd.github.io/shuangti/guide/#stars)

## 管理员须知

旧机构服务可继续处理原有业务。共同授课、共带、保存跟课分工和跨老师交接历史记录需要 **v2.2.0 机构服务**。桌面端更新不会自动升级机构数据库。先由管理员完成服务备份和[升级检查](https://github.com/cecilwwww-cmd/shuangti/tree/v2.2.0/deploy/sync220)，再开放新功能。原有教师入口继续使用。

# 双提工作台正式版 v2.1.5

[官网](https://cecilwwww-cmd.github.io/shuangti/) · [下载与安装](https://cecilwwww-cmd.github.io/shuangti/download/) · [在线手册](https://cecilwwww-cmd.github.io/shuangti/guide/) · [下载 PDF](https://github.com/cecilwwww-cmd/shuangti/releases/download/v2.1.5/shuangti-manual-v2.1.5.pdf)

2027-01-02（北京时间）

- 【新增】机构教师端可勾选「在这台电脑上保持登录」，重开 Obsidian 后可继续使用，最长 30 天。共用电脑请勿勾选。
- 【新增】登录、注册或修改密码时，点密码框旁的眼睛可显示或隐藏密码。
- 【调整】短暂断线时，发件箱在当前会话保留待发送的消息，恢复连接后自动重试。
- 【修复】减少网络短暂波动引起的反复重连，持续断网时仍会提示。

## 如何更新

保存工作，确认消息已发出，在原 Obsidian 仓库点「软件更新 → 更新」。首页没打开时，按 Ctrl + P（Mac 用 ⌘ + P）搜索「软件更新」。教师端 v2.1.0-beta.2 起、主控台 v2.1.0 起支持直接更新。更早的同步版请看[旧仓库升级步骤](https://cecilwwww-cmd.github.io/shuangti/guide/#update)。不要用新 ZIP 覆盖旧仓库。

本次无需重装服务器。原机构连接和已开通的教师入口继续使用。尚未开通的机构可按 [v2.1.3 教师入口说明](https://github.com/cecilwwww-cmd/shuangti/tree/v2.1.3/deploy/teacher)开通一次。

## 怎样保持登录

在 Windows 或 Mac 上用 Obsidian 1.11.5 或更高版本打开教师端。用正式机构连接码接入后，在主窗口登录或注册时可自行勾选。勾选前请确认电脑只供本人使用，仓库里的插件都可信。主控台、演示、纯网页和手填 HTTPS 地址均不提供此项。

账号和密码在本机加密保存。点「退出登录」或修改密码会清除本机保存的登录信息。失效后请重新登录。[查看登录设置](https://cecilwwww-cmd.github.io/shuangti/guide/#settings/remember)

## 发消息时断线怎么办

请保持工作台打开，在「消息」的「发件箱」查看进度，不必另发一条。退出登录、切换课程或关闭工作台前，先到「已发送」核对。关掉工作台后不会继续补发。[查看消息说明](https://cecilwwww-cmd.github.io/shuangti/guide/#inbox/pending)

# 双提工作台正式版 v2.1.4

[官网](https://cecilwwww-cmd.github.io/shuangti/) · [下载与安装](https://cecilwwww-cmd.github.io/shuangti/download/) · [在线手册](https://cecilwwww-cmd.github.io/shuangti/guide/) · [下载 PDF](https://github.com/cecilwwww-cmd/shuangti/releases/download/v2.1.4/shuangti-manual-v2.1.4.pdf)

2027-01-02（北京时间）

- 【调整】原仓库已连接机构时，更新或重开教师端后选身份，用原账号和密码登录，无需再填邀请码。
- 【调整】本机体验页的按钮改为「连接机构」。已有账号只填机构连接码，首次注册或重置密码才粘贴完整邀请。
- 【修复】旧窗口检查更新时，不再用过时的设置覆盖已保存的机构连接。

## 如何更新

在原 Obsidian 仓库保存工作，点「软件更新 → 更新」。首页没打开时，按 Ctrl + P（Mac 用 ⌘ + P）搜索「软件更新」。教师端 v2.1.0-beta.2 起、主控台 v2.1.0 起支持直接更新。更早的同步版请看[旧仓库升级步骤](https://cecilwwww-cmd.github.io/shuangti/guide/#update)。不要用新 ZIP 覆盖旧仓库。

更新会保留原仓库已保存的机构连接。主控台仍用原管理员账号登录，无需重新开通机构。本次无需重装服务器。已开通的教师入口继续使用，尚未开通的机构可按 [v2.1.3 教师入口说明](https://github.com/cecilwwww-cmd/shuangti/tree/v2.1.3/deploy/teacher)开通一次。

## 更新后仍看到本机体验

如果新装了教师端，或原仓库已丢失机构连接，点「连接机构」，只粘贴机构连接码。确认连接后选原身份，用原账号和密码登录。原来使用 HTTPS 地址的机构仍填原地址。已有账号无需重新注册，也不用重发邀请。[查看登录步骤](https://cecilwwww-cmd.github.io/shuangti/guide/#start/connect)

本机体验账号不能登录正式机构。「仅限本机联调」邀请从未在正式机构生效，升级也不会把本机账号或资料转入机构。要首次注册或重置密码，请管理员从已连接机构的主控台私发完整正式邀请。

# 双提工作台正式版 v2.1.3

[官网](https://cecilwwww-cmd.github.io/shuangti/) · [下载与安装](https://cecilwwww-cmd.github.io/shuangti/download/) · [在线手册](https://cecilwwww-cmd.github.io/shuangti/guide/) · [下载 PDF](https://github.com/cecilwwww-cmd/shuangti/releases/download/v2.1.3/shuangti-manual-v2.1.3.pdf)

2027-01-02（北京时间）

- 【新增】机构开通教师入口后，粘贴完整邀请、设置密码即可进入，无需手动报设备码。新装教师端随附 OpenCode。
- 【调整】优先沿用已选代理，按需下载 OpenCode。首次配置请填写自己的 DeepSeek 或 Gemini API 密钥。
- 【修复】「仅限本机联调」邀请不能跨电脑使用。请管理员先连接机构，再发新邀请。粘贴机构邀请后，工作台加载失败会自动重试。新连接仍保留尚未送达的邀请，不重复提交注册。

## 如何更新

已有教师端 v2.1.0-beta.2 或更高版本，先保存工作，点「软件更新 → 更新」。若工作台首页没打开，在 Obsidian 命令面板搜索「软件更新」，更新本仓库。Windows 按 Ctrl + P，Mac 按 ⌘ + P。更早的同步版请按[升级说明](https://cecilwwww-cmd.github.io/shuangti/guide/#update)操作，不要用 ZIP 覆盖原仓库。新装请按系统和芯片下载教师端，完整解压后用 Obsidian 打开。

## 老师怎样进入机构

机构开通教师入口后，在 v2.1.3 教师端点「连接机构」，粘贴整段正式邀请，核对身份，设置密码后点「激活并登录」。以前收到、仍在有效期内且未用过的正式邀请可以继续用。已有账号换电脑时，只需填机构连接码，再用原账号和密码登录。

请技术管理员按[开通教师入口](https://github.com/cecilwwww-cmd/shuangti/tree/v2.1.3/deploy/teacher)在机构服务器上开通独立的教师加密服务（TCP 443），每家机构只需开通一次。原 v2.1.0 服务无需重装或迁移。已登记设备照常使用，主控台新设备仍由技术管理员登记审批。使用已有 HTTPS 地址的机构可沿用原地址。

仍在使用 beta.2 服务的机构，启用组长前请先备份，按[服务升级说明](https://github.com/cecilwwww-cmd/shuangti/tree/v2.1.0/deploy/upgrade)升级到 v2.1.0。

## 在另一台电脑上打不开工作台

先看邀请首行。写着「仅限本机联调」时，请勿继续使用或转发旧码。管理员在主控台点「连接机构」，核对机构里的课程和老师账号，再私发[新的机构邀请](https://cecilwwww-cmd.github.io/shuangti/guide/#people/new)。本机资料不会自动转入机构。

旧教师端若提示「生成设备码」，请先更新。新版加载失败时先等自动重试，仍失败时点「重新连接」。不要把本机地址填进机构栏。仍进不去请管理员确认教师入口是否已开通，不要发送密码或关闭防护。[查看连接排查步骤](https://cecilwwww-cmd.github.io/shuangti/guide/#trouble/invite)

## 第一次打开智能助手

在完整教师端以联席或组长身份登录，点「智能助手」打开 Copilot 对话。无需手动选择代理或下载 OpenCode。更新包只含双提程序。若本机缺少匹配的 OpenCode，首次使用时会按系统和芯片联网获取，部分较早的 x64 电脑需要兼容版。

首次配置时请准备好自己的 API 密钥，按[智能助手说明](https://cecilwwww-cmd.github.io/shuangti/guide/#copilot/chat)操作。双提不预置机构密钥，无需把密钥发给管理员。不使用助手也能正常归档、同步和派任务。

# 双提工作台正式版 v2.1.2

[官网](https://cecilwwww-cmd.github.io/shuangti/) · [下载与安装](https://cecilwwww-cmd.github.io/shuangti/download/) · [在线手册](https://cecilwwww-cmd.github.io/shuangti/guide/) · [下载 PDF](https://github.com/cecilwwww-cmd/shuangti/releases/download/v2.1.2/shuangti-manual-v2.1.2.pdf)

2027-01-02（北京时间）

- 【新增】组长在首页或「联席分配」的老师卡片上点「发任务」，可单发或同时发给多位老师。每人独立反馈。
- 【调整】组长在「任务与反馈」中分开查看「收到的」和「我发出的」，可按进行中、已完成或全部筛选。个人待办仍只对本人可见。
- 【修复】老师提交进度时，即使还没标记完成，发起人也能收到反馈提醒。

## 如何更新

在原来的 Obsidian 仓库里先保存工作，点「软件更新 → 更新」。等待程序重新载入，按提示重新登录。教师端 v2.1.0-beta.2 起、主控台 v2.1.0 起支持此操作。其他版本见[升级说明](https://cecilwwww-cmd.github.io/shuangti/guide/#update)，请勿用新下载的 ZIP 覆盖旧仓库。

本次为桌面更新。使用双提专用连接且机构服务已是 v2.1.0 时，直接更新桌面端即可。仍在运行 beta.2 的机构，开通组长前请管理员核对备份，按[升级说明](https://github.com/cecilwwww-cmd/shuangti/tree/v2.1.0/deploy/upgrade)把机构服务升至 [v2.1.0](https://github.com/cecilwwww-cmd/shuangti/releases/tag/v2.1.0)。使用自建 HTTPS 网页服务的团队请同步更新网页资源。

组长发的是普通任务，不会附加学生档案或原图。需要关联原题时，由本班主讲单独发给负责联席。请在「我发出的」查看每位接收人的进度。

# 双提工作台正式版 v2.1.1

[官网](https://cecilwwww-cmd.github.io/shuangti/) · [下载与安装](https://cecilwwww-cmd.github.io/shuangti/download/) · [在线手册](https://cecilwwww-cmd.github.io/shuangti/guide/) · [下载 PDF](https://github.com/cecilwwww-cmd/shuangti/releases/download/v2.1.1/shuangti-manual-v2.1.1.pdf)

2027-01-02（北京时间）

- 【修复】修复部分 Obsidian 桌面版把有效的同网演示邀请误判为过期的问题。退出演示时恢复此前的连接。

## 如何更新

教师端 v2.1.0-beta.2 起和主控台 v2.1.0 起，请先保存工作，打开「软件更新」点「更新」。自动载入后，回到原仓库重新登录。更早的同步版请按[说明书](https://cecilwwww-cmd.github.io/shuangti/guide/#update)升级旧仓库。直连 2.0 单独保留。

已使用 v2.1.0 机构服务的团队无需升级服务器。仍在使用 beta.2 专用服务的管理员，启用组长前请备份后按[原版升级说明](https://github.com/cecilwwww-cmd/shuangti/tree/v2.1.0/deploy/upgrade)使用 [v2.1.0 服务包](https://github.com/cecilwwww-cmd/shuangti/releases/tag/v2.1.0)升级一次。本次桌面更新不改机构数据。

## 第一次使用

联席、主讲和组长共用 `teacher`。管理员使用 `control`。按系统和芯片选择 ZIP，完整解压，用 Obsidian 桌面版打开对应文件夹。首次使用可点「三人演练」。实际班级由机构管理员发放个人邀请。官网只提供下载和说明。

已在同一台 Windows 电脑上用三个独立的 Obsidian 窗口验证同网邀请和三人协作。macOS 分发包已核验，尚未在实体 Mac 上验证。

# 双提工作台正式版 v2.1.0

[官网](https://cecilwwww-cmd.github.io/shuangti/) · [下载与安装](https://cecilwwww-cmd.github.io/shuangti/download/) · [在线手册](https://cecilwwww-cmd.github.io/shuangti/guide/) · [下载 PDF](https://github.com/cecilwwww-cmd/shuangti/releases/download/v2.1.0/shuangti-manual-v2.1.0.pdf)

2027-01-02（北京时间）

- 【新增】联席、主讲和组长共用一个教师端。组长可分配学生、发消息和分发飞书链接。开通组长需先升级机构服务。
- 【新增】主讲可一次把同一项任务发给联席和组长，两人分别反馈。组长收到普通任务时，不会看到其他老师名下的学生档案。
- 【新增】在「连接机构」粘贴完整邀请，核对身份后设置密码。使用私有通道的新设备按提示登记，批准后可自动连接。
- 【调整】管理员在独立主控台开通三类教师账号、建班和分配学生。「老师账号」可打开独立的教师标签页。
- 【调整】已有 HTTPS 机构和本机示例班继续可用。连接同一机构后，原图、讲评、答疑和任务自动同步。主讲只读档案，打开详情也能看到新讲评和反馈。
- 【新增】教师端从 beta.2 起、主控台从本版起可在线一键更新。新版可升级已关闭的同类旧仓库。
- 【新增】教师端点「三人演练」，可在同一台电脑打开组长、主讲、联席三个标签页，练习转交、归档和任务反馈。

## 第一次使用

联席、主讲和组长选 `teacher`，管理员选 `control`。Windows 选 x64，macOS 按芯片选 Apple 或 Intel。完整解压 ZIP，用 Obsidian 桌面版 1.11.4 及以上打开对应文件夹。Mac 版尚待实机验证。

教师可以先用虚拟班级练习。正式注册请向管理员领取个人邀请，按[连接机构](https://cecilwwww-cmd.github.io/shuangti/guide/#start/connect)的提示操作。官网只提供软件和文档，不接收学生档案。

## 从旧版升级

**教师端 beta.2 及以后的教师端、正式版主控台**　先保存工作，再点提示中的「更新」。自动载入后，在原仓库重新登录。无需手动下载 `.stupdate` 文件。

**教师端 beta.1 或测试版主控台**　保存并关闭旧仓库。将相同系统和芯片的新版同类 ZIP 解压到新文件夹。用 Obsidian 打开新版，点「软件更新 → 升级旧仓库」，选择原文件夹。完成后继续使用原仓库。

**直连 2.0**　数据格式不同，请单独保留。不要覆盖旧仓库。

机构服务由管理员另行备份和升级。旧服务仍支持联席和主讲。启用组长前请更新机构服务并核对权限。[查看完整更新步骤](https://cecilwwww-cmd.github.io/shuangti/guide/#update)

# 双提同步试用版 v2.1.0-beta.2

[选择设备下载](https://cecilwwww-cmd.github.io/shuangti/download/) · [在线说明书](https://cecilwwww-cmd.github.io/shuangti/guide/) · [更新日志](https://cecilwwww-cmd.github.io/shuangti/guide/#changelog) · [PDF 说明书](https://github.com/cecilwwww-cmd/shuangti/releases/download/v2.1.0-beta.2/shuangti-manual-v2.1.0-beta.2.pdf)

- 联席和主讲的教师端默认检查新版本。发布新板块和功能后，点提醒里的「更新」，工作台会自行下载、校验、安装和重新载入。重新登录即可。
- 更新保留原仓库、个人设置、Copilot 和教学数据。本机旧数据库首次打开前会建立升级快照。
- 官网沿用米色和蓝色，新增可筛选的更新日志、实景放大和复制下载页链接。手册支持离线搜索与整册打印。

## 从旧版升级

**已安装同步试用版 beta.1**　第一次请先完全关闭原仓库，将新教师端 ZIP 解压到另一个文件夹。用 Obsidian 打开新版，在选择身份页点「软件更新 → 升级旧仓库」，选择原来的教师端文件夹。完成后继续打开原仓库。以后的常规版本更新直接点「更新」即可。

**仍在使用直连 2.0**　请保留原件。旧版直连和同步试用版的数据格式不同，不能直接覆盖。

## 首次使用

联席和主讲下载名称含 `teacher` 的 ZIP。Windows 请选择 x64，Mac 按设备选 Apple 芯片或 Intel。完整解压，用 Obsidian 桌面版 1.11.4 及以上打开仓库。`.stupdate` 是给已安装的教师端自动读取的程序，用户无需手动下载。

官网仅提供软件和说明。跨电脑同步需连接同一机构的 HTTPS 服务。管理员应单独备份和升级服务。升级前请保存工作。Windows 教师端通过 Obsidian 实机验证，Mac 已检查安装包和处理器架构，仍待 Mac 实机验证。

# 双提同步试用版 v2.1.0-beta.1

[选择设备下载](https://cecilwwww-cmd.github.io/shuangti/download.html) · [在线说明书](https://cecilwwww-cmd.github.io/shuangti/guide.html) · [PDF 说明书](https://github.com/cecilwwww-cmd/shuangti/releases/download/v2.1.0-beta.1/shuangti-manual-v2.1.0-beta.1.pdf)

- 教师端合并联席和主讲。选择身份、登录、确认课程，左下角可查历史学期。主控台独立管理学期、师生名单、分工和备份。
- 联席拖入 ClassIn 图片、文件夹或 ZIP，明确匹配本人的学生才会自动归档。支持企业微信截图、逐问订正、期末测评和人工修订。
- 主讲只读自己班级的档案和原图，按班级派任务并查看反馈。个人待办和收到的任务分开，消息和资料链接可以指定接收人。
- 开放米色、海蓝和夜间三种外观。官网与使用说明中的工作台插图可切换浅色和夜间，点图可放大。

## 选哪个文件

- 名称含 `teacher` 的 ZIP 给联席和主讲，含 `control` 的 ZIP 给管理员。
- `windows-x64` 适合 64 位 x86 Windows。`macos-arm64` 对应苹果芯片，`macos-x64` 对应 Intel。
- 完整解压，用 Obsidian 桌面版 1.11.4 或更高版本打开里面的仓库。请核对来源再启用插件。可用 `SHA256SUMS.txt` 校验文件。
- Windows 已在 Obsidian 中试用，Mac 完成归档与处理器架构检查，仍待实机验证。

## 试用范围

示例班完全使用虚构资料。跨电脑同步需要自行部署同一套机构 HTTPS 服务，官网仅供阅读和下载。账号采用管理员邀请开通，暂未接入短信。Copilot 及图片分析按需配置。请保留旧版仓库，勿混用两版数据库。
