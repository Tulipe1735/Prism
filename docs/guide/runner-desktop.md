# 在 Runner 上操作桌面

Runner 通过 [agent-desktop](https://github.com/vercel-labs/agent-desktop)
操作本机的桌面应用。它读取操作系统的无障碍树，不靠截图：每个可操作的元素在快照中带一个引用，Agent 对引用点击或输入，再读一次快照核对结果。agent-desktop 作为一台[本地 MCP 服务器](runner-mcp.md)运行，审批与工作台显示和其他本地 MCP 调用相同。为什么这样接入见
[ADR 0007](../adr/0007-desktop-through-agent-desktop-mcp.md)。

## 平台

| 要操作的桌面 | Runner          | 要求                                            |
| ------------ | --------------- | ----------------------------------------------- |
| Windows      | PowerShell      | Windows 10 1809 或更新版本                      |
| macOS        | macOS Runner    | macOS 13 或更新版本，授予「辅助功能」权限       |
| Linux        | 该环境的 Runner | Ubuntu 24.04 或更新版本，X11 或 Wayland，AT-SPI |

WSL Runner 操作不到 Windows 桌面。

## 安装

在运行 Runner 的环境中安装：

```bash
npm install -g agent-desktop
agent-desktop status
```

`status` 显示平台和权限状态。在 macOS 上运行
`agent-desktop permissions --guide`，按提示授予「辅助功能」权限。

## 配置

在 `~/.prism-runner/mcp.json` 中加入：

```json
{
  "mcpServers": {
    "desktop": {
      "command": "agent-desktop",
      "args": ["mcp"],
      "tools": [
        "desktop_skills_get",
        "desktop_status",
        "desktop_list_apps",
        "desktop_list_windows",
        "desktop_launch",
        "desktop_batch",
        "desktop_clipboard_get",
        "desktop_clipboard_set",
        "desktop_clipboard_clear",
        "desktop_screenshot",
        "desktop_snapshot",
        "desktop_find",
        "desktop_get",
        "desktop_is",
        "desktop_wait",
        "desktop_click",
        "desktop_double_click",
        "desktop_right_click",
        "desktop_type",
        "desktop_set_value",
        "desktop_clear",
        "desktop_focus",
        "desktop_select",
        "desktop_toggle",
        "desktop_check",
        "desktop_uncheck",
        "desktop_expand",
        "desktop_collapse",
        "desktop_scroll",
        "desktop_scroll_to",
        "desktop_press"
      ]
    }
  }
}
```

然后重启 Runner。工作台的 Runner 面板会在这台 Runner 下显示 `desktop` 和 31 个工具。

`tools`
是必需的。agent-desktop 提供 75 个工具，超过 Runner 每台 MCP 服务器 64 个的上限，不写清单时服务器显示为连接失败。

## 工具清单

除了读取界面和对引用执行动作的工具，上面的清单还包含下面这些工具。从清单中去掉一项，Agent 就不能直接使用对应的能力：

| 工具                  | 能做什么                                      |
| --------------------- | --------------------------------------------- |
| `desktop_launch`      | 以任意参数启动任意程序                        |
| `desktop_batch`       | 执行任意 agent-desktop 命令，不受这份清单约束 |
| `desktop_clipboard_*` | 读取、改写或清空剪贴板                        |
| `desktop_screenshot`  | 截屏，并能把图片写到任意路径                  |

`desktop_batch`
能执行清单外的命令，所以保留它时清单不是严格边界。要让清单严格限定 Agent 能做的事，去掉
`desktop_batch`。

下面这些工具不在清单中，加进去就等于在这台 Runner 上允许对应的能力：

| 工具                                               | 能做什么                       |
| -------------------------------------------------- | ------------------------------ |
| `desktop_sandbox_*`                                | 安装沙箱组件，在沙箱中运行命令 |
| `desktop_trace_export`                             | 把操作记录写到任意路径         |
| `desktop_list_notifications` 等通知工具            | 读取或处理其他应用的通知       |
| `desktop_mouse_*`、`desktop_drag`、`desktop_hover` | 按屏幕坐标操作鼠标             |

窗口管理工具（如 `desktop_focus_window`、`desktop_close_app`）可按需加入。所有工具名用
`agent-desktop mcp`
的工具列表核对：清单中写了服务器没有的工具名时，服务器显示为连接失败，并给出这个工具名。

## 在会话中使用

告诉 Agent 用哪个 Runner，并让它先读使用说明，例如：

> 先用 Windows Runner 上 `desktop` 的 `desktop_skills_get` 读 `desktop`
> 说明，再打开计算器算 1+2，读结果核对。

`desktop_launch` 打开的应用在 Runner 停止后继续运行。

Agent 读取应用的快照，对引用点击，再读一次核对结果。应用名是进程名：Windows 计算器是
`CalculatorApp`，不是 `calc`。不确定时让 Agent 先调用 `desktop_list_apps`。

默认的点击和输入走无障碍接口，不移动鼠标、不抢占焦点，你可以同时使用电脑。一台 Runner 上的所有会话共用同一个桌面。

## 真实键鼠输入

有的应用不响应无障碍接口的动作。要允许真实的键鼠输入，把 `args` 改为
`["mcp", "--headed"]`
并重启 Runner。之后点击和输入会移动鼠标、抢占焦点，操作期间不要使用电脑。模型无法通过工具参数开启这一模式，审批卡片也不显示它是否开启。

## 审批与安全

桌面调用按[本地 MCP 的权限规则](runner-mcp.md#权限与审批)审批。agent-desktop 的工具都不带只读标记，因此：

- 只读档位拒绝所有桌面调用。
- 根目录内可写档位每次调用都要审批，自动执行模式下的快照也一样。
- 要连续操作、不逐步审批，需要把 Runner 设为完全访问档位，此时命令也不再审批。

桌面操作不受根目录约束，agent-desktop 也不在[命令沙箱](runner-sandbox.md)内。快照包含目标窗口中的文字，列出应用和窗口会显示其他窗口的标题，剪贴板可能含有与任务无关的内容；这些结果会发送到服务端、保存在会话中并交给模型。截图只以摘要显示，图片本身不发给模型。操作含私人内容的应用前，先关掉不想让 Agent 读到的窗口。
