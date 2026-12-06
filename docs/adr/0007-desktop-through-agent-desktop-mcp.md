# 桌面操作通过 agent-desktop 作为 Runner 本地 MCP 服务器接入，工具由本机清单限定

Runner 不内置桌面工具。用户在 `~/.prism-runner/mcp.json` 中把
[agent-desktop](https://github.com/vercel-labs/agent-desktop) 配置为本地 stdio
MCP 服务器（`agent-desktop mcp`），并在同一项中用 `tools`
字段列出 Agent 可用的工具。Runner 只报告和调用清单内的工具。桌面调用沿用 M3 的
`mcp_call`、审批规则和工作台显示，不为桌面另设档位或审批类别。真实键鼠输入（`--headed`）只能写在本机配置的
`args` 中。

原型使用 agent-desktop 1.4.0：

- `agent-desktop mcp`
  提供 75 个工具，全部不带 annotations，超过 Runner 每台服务器 64 个的上限，agent-desktop 也没有筛选工具的参数。不加清单时服务器显示为连接失败。
- 在 Windows 11 上由 PowerShell 启动时无需额外授权。读取计算器快照得到 39 个引用、9.5
  KB；按引用依次点击 1、+、2、= 后再读，显示为 3。点击通过 UI
  Automation 的语义接口执行，不移动鼠标。
- 在 Linux 上，Runner 的本地 MCP 代码按 25 个工具的清单连接 agent-desktop 后服务器就绪。`desktop_status`
  与 `desktop_skills_get` 往返成功，后者 33
  KB，在 Runner 每次 50,000 字节的输出上限之内。未列入清单的 `desktop_launch`
  在完全访问档位下也被 Runner 拒绝。
- 工具参数中没有 `headed`。在 `desktop_batch` 的命令参数里加 `headed` 会被拒绝。
- `desktop_launch` 按模型给出的参数启动任意可执行文件：原型用它运行 `touch`
  写出了文件。`desktop_batch` 能执行任意 agent-desktop 命令，包括
  `launch`、`clipboard-get` 和 `screenshot`，不受工具清单约束。
- 在 Linux 上，`desktop_launch` 启动的进程有自己的进程组，父进程是 PID
  1。Runner 结束 MCP 进程组时，这些应用继续运行。
- 原型在指定 Xvfb 虚拟显示器的 Linux 环境中运行时，`clipboard-get`
  读到了用户正在使用的剪贴板，`screenshot`
  返回 2560×1600 的图像，而不是虚拟显示器的 1280×800。原因未查明。

其他方案：

- 把 Runner 的工具上限调到 75 以上：要同时改协议、服务端和 Runner，并把启动程序、沙箱、剪贴板和截图工具全部交给模型；agent-desktop 之后的版本还会增减工具。
- 通过 `run_command` 调用 agent-desktop CLI：`agent-desktop click`
  不属于高风险命令，在自动执行模式下会不经审批直接运行。
- Runner 识别 agent-desktop 并检查它的参数，例如拆开
  `desktop_batch`：Runner 要理解某一个 MCP 服务器的命令格式，agent-desktop 升级后就会失效。

## 后果

- M7 的代码改动只有 `mcp.json` 的 `tools` 字段。它对所有本地 MCP 服务器生效；未写
  `tools`
  时行为不变。清单中的工具服务器没有提供时，这台服务器显示为连接失败并给出工具名，拼写错误和升级后改名不会悄悄少掉工具。
- 权限沿用 M3：只读档位拒绝；根目录内可写档位每次调用都要审批，包括自动执行模式下的快照，因为 agent-desktop 的工具都不带
  `readOnlyHint`，快照也读取根目录以外的内容；完全访问档位直接运行。一次「快照、点击、再快照」在根目录内可写档位下要审批三次，连续操作只能用完全访问档位。由本机把某些工具标为只读留待实际使用后再定。
- 清单是本机用户决定哪些桌面动作存在的地方，和档位一样只能在 Runner 所在的电脑上设定。指南推荐 31 个工具，包含
  `desktop_launch`、`desktop_batch`、剪贴板的
  `desktop_clipboard_get`、`desktop_clipboard_set`、`desktop_clipboard_clear` 和
  `desktop_screenshot`：Agent 可以启动程序、读写剪贴板和截屏，这些动作每次都经过审批。推荐清单不含
  `desktop_sandbox_*`、按屏幕坐标操作鼠标的工具和通知工具。
- 推荐清单含 `desktop_batch`，因此清单不是这台服务器的严格边界：`desktop_batch`
  能执行任意 agent-desktop 命令，包括清单外的命令。清单只去掉这些命令的直接入口。要让清单成为严格边界，从清单中去掉
  `desktop_batch`。
- `--headed`
  不单独审批：它只能写在本机配置中，模型无法通过工具参数开启。开启后点击和输入会移动真实的鼠标、抢占焦点，审批卡片不显示这一区别，因此指南默认不开启。
- 隐私：快照包含目标窗口中的文字，列出应用和窗口会暴露其他窗口的标题，剪贴板可能含有与任务无关的内容。这些结果发送到服务端，写入会话日志并交给模型。截图作为 MCP 图片只以摘要显示；`desktop_screenshot`
  和 `desktop_launch` 能把文件写到根目录以外的任意路径。
- `desktop_launch` 启动的应用在 Runner 停止后继续运行。
- agent-desktop 进程不在命令沙箱内。它把快照引用和会话状态保存在用户目录的
  `.agent-desktop` 中，位于根目录之外。一台 Runner 上的所有会话共用同一个桌面。
- 平台：Windows 10 1809+ 由 PowerShell Runner 操作 Windows 桌面，WSL
  Runner 操作不到；macOS 13+ 需要用户授予「辅助功能」权限；Linux 需要 Ubuntu
  24.04+ 与 AT-SPI。macOS 与 Ubuntu 尚未实测。
- 复杂应用的完整快照可能超过 Runner 的输出上限而被截断。agent-desktop 建议先用骨架快照定位、再按区域读取。它的使用说明在
  `desktop_skills_get` 中；MCP 服务器的 `instructions`
  要求模型先读这份说明，但 Runner 不转发 `instructions`，所以由用户在会话中提示。
