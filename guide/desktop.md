---
title: 桌面操作
parent: 使用指南
nav_order: 6
---

# 在 Runner 上操作桌面
{: .no_toc }

Runner 通过 [agent-desktop](https://github.com/vercel-labs/agent-desktop) 操作本机的桌面应用。它读取操作系统的无障碍树，不靠截图：快照里每个可操作元素带一个引用，Agent 对引用点击或输入，再读一次快照核对结果。agent-desktop 作为一台[本地 MCP 服务器](runner-mcp.md)运行，审批和工作台显示与其他本地 MCP 调用相同。为什么这样接入见 [ADR 0007](../reference/adr.md)。

1. TOC
{:toc}

## 平台

| 要操作的桌面 | Runner | 要求 |
| --- | --- | --- |
| Windows | PowerShell | Windows 10 1809 或更新版本 |
| macOS | macOS Runner | macOS 13 或更新版本，授予「辅助功能」权限 |
| Linux | 该环境的 Runner | Ubuntu 24.04 或更新版本，X11 或 Wayland，AT-SPI |

WSL Runner 操作不到 Windows 桌面。

## 安装

在 Runner 所在环境安装：

```bash
npm install -g agent-desktop
agent-desktop status
```

`status` 显示平台和权限状态。在 macOS 上运行 `agent-desktop permissions --guide`，按提示授予「辅助功能」权限。

## 配置

在 `~/.prism-runner/mcp.json` 里加入：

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

重启 Runner 后，工作台的 Runner 面板会在这台 Runner 下显示 `desktop` 和 31 个工具。

{: .warning }
`tools` 是必需的。agent-desktop 提供 75 个工具，超过每台服务器 64 个的上限，不写清单时服务器显示为连接失败。

## 工具清单

除了读取界面和对引用执行动作的工具，上面的清单还包含下面这些。从清单里去掉一项，Agent 就不能直接用对应的能力：

| 工具 | 能做什么 |
| --- | --- |
| `desktop_launch` | 以任意参数启动任意程序 |
| `desktop_batch` | 执行任意 agent-desktop 命令，不受这份清单约束 |
| `desktop_clipboard_*` | 读取、改写或清空剪贴板 |
| `desktop_screenshot` | 截屏，并能把图片写到任意路径 |

`desktop_batch` 能执行清单外的命令，所以保留它时清单不是严格边界。想让清单严格限定 Agent 能做的事，去掉 `desktop_batch`。

下面这些工具不在清单里，加进去就等于在这台 Runner 上允许对应的能力：

| 工具 | 能做什么 |
| --- | --- |
| `desktop_sandbox_*` | 安装沙箱组件，在沙箱里运行命令 |
| `desktop_trace_export` | 把操作记录写到任意路径 |
| `desktop_list_notifications` 等通知工具 | 读取或处理其他应用的通知 |
| `desktop_mouse_*`、`desktop_drag`、`desktop_hover` | 按屏幕坐标操作鼠标 |

窗口管理工具（如 `desktop_focus_window`、`desktop_close_app`）可以按需加入。所有工具名用 `agent-desktop mcp` 的工具列表核对：清单里写了服务器没有的工具名时，服务器显示为连接失败，并给出这个工具名。

## 在会话里使用

告诉 Agent 用哪台 Runner，并让它先读使用说明，例如：

> 先用 Windows Runner 上 `desktop` 的 `desktop_skills_get` 读 `desktop` 说明，再打开计算器算 1+2，读结果核对。

- 应用名是进程名：Windows 计算器是 `CalculatorApp`，不是 `calc`。不确定时让 Agent 先调用 `desktop_list_apps`。
- 默认的点击和输入走无障碍接口，不移动鼠标、不抢焦点，你可以同时用电脑。
- 一台 Runner 上的所有会话共用同一个桌面。
- `desktop_launch` 打开的应用在 Runner 停止后继续运行。

## 真实键鼠输入

有的应用不响应无障碍接口的动作。要允许真实键鼠输入，把 `args` 改成 `["mcp", "--headed"]` 并重启 Runner。之后点击和输入会移动鼠标、抢焦点，操作期间别用电脑。

模型无法通过工具参数开启这个模式，审批卡片也不显示它是否开启。

## 审批与安全

桌面调用按[本地 MCP 的权限规则](runner-mcp.md#permissions)审批。agent-desktop 的工具都不带只读标记，所以：

- 只读档位拒绝所有桌面调用。
- 根目录内可写档位每次调用都要审批，自动执行模式下的快照也一样。
- 想连续操作不逐步审批，要把 Runner 设成完全访问，此时命令也不再审批。

{: .warning }
桌面操作不受根目录约束，agent-desktop 也不在[命令沙箱](permissions.md#sandbox)内。快照包含目标窗口里的文字，列出应用和窗口会显示其他窗口的标题，剪贴板可能有和任务无关的内容；这些结果都会发到服务端、存进会话并交给模型。截图只以摘要显示，图片本身不发给模型。操作含私人内容的应用前，先关掉不想让 Agent 读到的窗口。
