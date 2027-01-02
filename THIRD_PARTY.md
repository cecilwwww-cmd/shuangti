# 第三方组件

双提自行编写的代码采用 MIT 许可。下列组件保留各自的许可和署名。

| 组件 | 用途 | 随附许可 |
| --- | --- | --- |
| [KaTeX 0.16.28](https://github.com/KaTeX/KaTeX/releases/tag/v0.16.28) | 公式和字体，本地加载 | [MIT](public/vendor/KATEX-LICENSE.txt) |
| [Lucide 1.8.0](https://github.com/lucide-icons/lucide) | 界面图标 | [ISC 与 MIT](public/vendor/LUCIDE-LICENSE.txt) |
| [Node.js 24.15.0](https://nodejs.org/dist/v24.15.0/) | 便携包内的本地服务运行环境 | 随对应平台的二进制文件提供原始 LICENSE，包含各组件声明 |
| [Obsidian Copilot 4.1.1](https://github.com/logancyang/obsidian-copilot/releases/tag/4.1.1) | 教师端压缩包中独立、未修改的 Copilot 插件 | AGPL-3.0，随包提供原始 LICENSE 和该标签的完整源码 source.zip |
| [OpenCode 2.2.7](https://github.com/anomalyco/opencode/releases/tag/v2.2.7) | 教师端智能助手使用的本地程序 | [MIT](public/opencode-license.txt)，教师端还在程序旁附带 runtime/opencode-LICENSE.txt |

Obsidian 由使用者自行从官网安装。Copilot 仅由打包工具从原作者发布页和对应源码标签取用，独立于双提插件，可单独停用、更新或移除。双提不重新许可该插件。原始发布物和源码的校验值固定在 [打包工具](https://github.com/cecilwwww-cmd/shuangti/blob/v2.1.3/tools/package.py) 中。服务和订阅由使用者自行配置。

OpenCode 使用 Copilot 4.1.1 指定版本的官方 npm 平台包。Windows x64 和 Intel Mac 的新装教师端均采用 baseline 兼容版，以支持没有 AVX2 的电脑。Apple 芯片 Mac 使用 darwin-arm64。打包时分别按[发行清单](server/assistant-assets.cjs)核对原包和程序的 SHA-256。主控台与增量更新包均不携带 OpenCode 二进制文件。

双提源码库不含 Obsidian 程序、个人模型密钥或生产数据库。公开演示班的姓名、作答图和反馈均是虚构示例。
