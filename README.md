# Prism

[English](README.en.md) | 简体中文

**Prism 正在重写为多用户网页 Agent 服务。**

在手机或电脑浏览器打开 Prism，Agent 在服务端运行，并通过你在自己电脑上连接的 Runner，在 Windows
PowerShell 或 WSL bash 中执行命令与文件操作；能力来自内置工具、MCP 与 skills。

网页重写已提供
[M1 预览版](https://github.com/Tulipe1735/Prism/releases/tag/web-m1-preview.1)。目标与里程碑见[重写计划](docs/rewrite-plan.md)，决定见
[ADR](docs/adr/)，术语见 [GLOSSARY.md](GLOSSARY.md)。

从源码启动工作台并连接 Windows、WSL Runner，见 [M1 实机验收](docs/guide/m1-preview.md)。

需要旧版 Windows 桌面工作台，请使用
[v0.6.1](https://github.com/Tulipe1735/Prism/releases/tag/v0.6.1)；它不再更新。

## 安全说明

Runner 会在你的电脑上执行 Agent 发来的命令。在支持沙箱的 Linux、WSL 和 macOS 上，「根目录内可写」档位限制命令直接写入根目录及允许的位置，读取仍可访问根目录外。命令可能通过本地服务在沙箱外写入。Windows 和其他沙箱不可用的环境仍无操作系统写入约束。高风险命令判定只是防误操作的护栏。只把 Runner 连接到你信任的 Prism 服务端。详见
[Runner 命令沙箱](docs/guide/runner-sandbox.md)。

配置为本地 MCP 的浏览器不在沙箱内，接管已登录的 Chrome 后可操作所有已登录网站，见[在 Runner 上使用浏览器](docs/guide/runner-browser.md)。配置为本地 MCP 的桌面操作也不在沙箱内，能启动任意程序并读取桌面上的窗口内容，见[在 Runner 上操作桌面应用](docs/guide/runner-desktop.md)。

## 许可

MIT License。
