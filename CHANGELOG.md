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
