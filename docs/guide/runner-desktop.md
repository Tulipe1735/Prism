# 在 Runner 上操作桌面应用

Runner 通过 [agent-desktop](https://github.com/vercel-labs/agent-desktop)
操作本机的桌面应用。agent-desktop 读取操作系统的无障碍树，不靠截图识别界面。它作为一台[本地 MCP 服务器](runner-mcp.md)运行，桌面调用的审批与工作台显示和其他本地 MCP 调用相同。为什么这样接入见
[ADR 0007](../adr/0007-desktop-through-agent-desktop-mcp.md)。

## 选择 Runner

桌面操作只能作用于 Runner 所在的桌面会话：

| 桌面    | Runner              | 要求                                                        |
| ------- | ------------------- | ----------------------------------------------------------- |
| Windows | PowerShell Runner   | Windows 10 1809+，Runner 在已登录用户的终端里运行           |
| macOS   | macOS Runner        | macOS 13+，授予「辅助功能」权限，截图还需要「屏幕录制」权限 |
| Linux   | 桌面会话中的 Runner | 有 AT-SPI 无障碍总线的桌面会话，推荐 Ubuntu 24.04+          |

WSL
Runner 操作不到 Windows 桌面。在 macOS 上，把权限授予启动 Runner 的终端应用，例如「终端」或 iTerm。

## 安装

在运行 Runner 的环境中安装 agent-desktop：

```bash
npm install -g agent-desktop
```

然后在同一个终端中运行 `agent-desktop status`。输出中的 `permissions.accessibility` 为
`granted` 时，agent-desktop 可以读取和操作桌面。不是 `granted` 时，按输出中的提示处理。

## 配置

在 `~/.prism-runner/mcp.json` 中加入：

```json
{
  "mcpServers": {
    "desktop": {
      "command": "agent-desktop",
      "args": ["mcp"]
    }
  }
}
```

然后重启 Runner。工作台的 Runner 面板会在这台 Runner 下显示 `desktop` 和 75 个工具。

## 在会话中使用

告诉 Agent 用哪个 Runner 操作哪个应用，例如「用 Windows Runner 上的 `desktop`
打开记事本，写入一行 hello」。Agent 读取窗口快照，快照中每个可操作元素带一个引用。Agent 对引用执行动作，再读一次快照核对结果。

默认配置只通过无障碍接口操作，不移动鼠标，不抢焦点。需要真实键鼠的动作会返回
`POLICY_DENIED`，例如 Windows 上的 `desktop_type` 和 `desktop_focus`。Agent 可以改用
`desktop_set_value` 直接写入文本框。

## 允许真实键鼠输入

要让 agent-desktop 移动鼠标和发送按键，在 `args` 中加入 `--headed`：

```json
"args": ["mcp", "--headed"]
```

然后重启 Runner。开启后，桌面调用会移动鼠标、切换窗口，可能打断你正在做的事。模型无法通过工具参数开启或关闭这一项，只有这份本机配置能决定。

## 审批与安全

桌面调用按 [本地 MCP 的权限规则](runner-mcp.md#权限与审批)
审批。agent-desktop 的工具都没有只读标记，因此：

- 只读档位拒绝所有桌面调用。
- 根目录内可写档位在逐条审批和自动执行两种模式下，每个桌面调用都要审批，包括读取快照。
- 要连续操作桌面、不逐步审批，需要把 Runner 设为完全访问档位，此时命令也不再审批。

桌面操作不受根目录约束，agent-desktop 也不在[命令沙箱](runner-sandbox.md)内。批准前核对审批卡片中的参数：

- `desktop_launch` 能带参数和环境变量启动任意程序。
- `desktop_screenshot`、`desktop_clipboard_get` 和 `desktop_trace_export`
  能把文件写到任意路径。
- `desktop_close_app` 带 `force` 时会丢弃未保存的内容。

## 隐私

快照、读取的控件文字、剪贴板文字和通知内容会发送到 Prism 服务端和你配置的模型，并保存在会话记录中。agent-desktop 不返回密码框的值，但只遮挡显示的文字可能被读出。截图只以摘要发送，图片本身留在 Runner 所在的电脑。

操作桌面前，关掉不想让模型读到的窗口和通知。
