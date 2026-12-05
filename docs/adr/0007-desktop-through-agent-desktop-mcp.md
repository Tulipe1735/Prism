# 桌面操作通过 agent-desktop 作为 Runner 本地 MCP 服务器接入

Runner 不内置桌面工具。用户在 `~/.prism-runner/mcp.json` 中把
[agent-desktop](https://github.com/vercel-labs/agent-desktop) 配置为本地 stdio
MCP 服务器（`agent-desktop mcp`），桌面调用沿用 M3 的
`mcp_call`、审批规则和工作台显示，与
[ADR 0005](0005-browser-through-agent-browser-mcp.md)
接入浏览器的方式相同。Runner 每台 MCP 服务器的工具上限从 64 提高到 128。

原型在 Linux 上用 Runner 自己的发现、报告和结果代码连接 agent-desktop 1.4.0：

- `agent-desktop mcp`
  把每个命令注册为一个工具，共 75 个，没有参数或环境变量可以筛选。旧上限 64 会让服务器显示为连接失败。工具列表报告为 42,674 字节，低于 131,072 字节的报告上限。
- 75 个工具都不带 `readOnlyHint`，包括 `desktop_snapshot`、`desktop_find` 和
  `desktop_get`。
- `--headed`、`--session` 和 `--trace` 只能写在 `mcp`
  命令行上，作用于每次调用。没有工具参数能开启真实键鼠输入。
- `desktop_launch` 启动的进程有自己的进程组，父进程是 PID
  1。Runner 结束 MCP 进程组时，这些应用继续运行。
- `desktop_status` 经 Runner 调用返回 `ok`。没有图形会话时，`desktop_snapshot` 返回
  `WINDOW_NOT_FOUND`，剪贴板返回 `PLATFORM_NOT_SUPPORTED`。

其他方案：

- 在 `mcp.json` 中加入按服务器的工具白名单：能去掉
  `desktop_sandbox_*`、`desktop_trace_*`
  和剪贴板等工具，但要新增配置格式、校验和文档。根目录内可写档位已经逐次审批每个桌面调用，白名单暂时只减少模型看到的工具名。
- 在 `mcp.json`
  中由本机用户标记只读工具，让快照在自动执行模式下直接运行：权限仍由本机决定，符合信任边界，但要扩展配置和 Runner 的审批判定。先在实机验收中确认逐次审批的负担，再决定是否需要。
- 为桌面操作新增档位或单独的工作台开关：档位只能在 Runner 本地设定，现有三档已经覆盖“拒绝、逐次审批、不审批”三种结果，新增档位不改变结果。
- 在 Go 中直接调用 UI
  Automation、AX 和 AT-SPI：需要为三个平台分别实现元素引用、无界面动作和核对，agent-desktop 已提供这些能力并持续维护。

## 后果

- 权限沿用 M3：只读档位拒绝桌面调用；根目录内可写档位在两种审批模式下都逐次审批每个桌面调用，包括快照；完全访问档位不审批。要连续操作桌面，只能用完全访问档位，此时命令也不再审批。
- `--headed` 由本机用户写进 `mcp.json`，模型无法开启，也不单独审批。默认配置不加
  `--headed`，agent-desktop 不移动鼠标、不抢焦点，需要真实输入的动作返回
  `POLICY_DENIED`。
- 桌面操作不受根目录约束，agent-desktop 不在命令沙箱内。`desktop_launch`
  能带参数和环境变量启动任意程序，`desktop_screenshot`、`desktop_clipboard_get` 和
  `desktop_trace_export` 能把文件写到任意路径。审批卡片显示完整参数。
- 快照、`desktop_get`、剪贴板文字和通知内容会发送到服务端和模型，并保存在会话记录中。agent-desktop 不返回密码类控件的值，但只遮挡显示的字段可能被读出。截图作为 MCP 图片只以摘要发送，像素不离开 Runner 所在的电脑。
- 平台：Windows 10 1809+ 由 PowerShell
  Runner 操作，Runner 必须运行在已登录用户的交互式桌面会话中；它不能向管理员权限运行的窗口输入。macOS
  13+ 依赖 M5 的 macOS
  Runner，用户要为启动 Runner 的终端应用授予「辅助功能」权限，截图还需要「屏幕录制」。Linux 需要 AT-SPI 桌面会话，推荐 Ubuntu
  24.04+。WSL Runner 操作不到 Windows 桌面。
- 128 个工具的上限仍低于 agent-browser `--tools all` 的 161 个。
