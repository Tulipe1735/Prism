---
title: 本地 MCP
parent: 使用指南
nav_order: 4
---

# 在 Runner 上使用本地 MCP
{: .no_toc }

1. TOC
{:toc}

## 配置 stdio 服务器

在 Runner 所在环境创建 `~/.prism-runner/mcp.json`。Windows PowerShell 和 WSL 各读自己的用户目录。改完配置后重启 Runner。

下面用 Python 启动一个自己写的 MCP 服务器。先在要运行它的 Python 环境里安装 `mcp`，再把 `notes_mcp.py` 放到 Runner 的根目录：

```python
import os

from mcp.server.fastmcp import FastMCP

mcp = FastMCP("notes")

@mcp.tool(annotations={"readOnlyHint": True})
def workspace_label() -> str:
    """Return the label for this workspace."""
    return os.environ.get("WORKSPACE_LABEL", "Notes")

if __name__ == "__main__":
    mcp.run(transport="stdio")
```

在 `mcp.json` 里填：

```json
{
  "mcpServers": {
    "notes": {
      "command": "python",
      "args": ["notes_mcp.py"],
      "env": { "WORKSPACE_LABEL": "Project notes" }
    }
  }
}
```

- `args` 和 `env` 可以省略。
- `command` 可以是可执行文件的绝对路径，也可以是 Runner 的 `PATH` 上的命令。
- 服务器在 Runner 的根目录里启动，继承 Runner 的环境，再叠加 `env` 里的值。

只添加你信任的服务器。

### 只开放部分工具

在这一项里加 `tools`，列出工具名，例如 `"tools": ["workspace_label"]`。Runner 只报告和调用列出的工具，其余工具在任何档位下都调用不了。列出的工具服务器没有提供时，这台服务器显示为连接失败，并给出这个工具名。

## 查看状态与调用工具

Runner 上线后报告本地 MCP 的状态和工具列表。工作台的 Runner 面板在每台在线 Runner 下列出服务器、工具数量和失败原因。

- 没有配置文件表示没有本地 MCP 服务器。
- 配置无效、服务器启动失败或进程退出时，Runner 保持在线，并报告对应错误。
- 一份配置最多 16 台服务器，每台最多报告 64 个工具，`tools` 清单也最多 64 项。工具更多的服务器用 `tools` 列出要用的。

在会话里告诉 Agent 用哪台 Runner 和哪个服务器，例如「用 WSL Runner 上 `notes` 的 `workspace_label` 读取标签」。调用只发往选中的 Runner。

- 执行默认 120 秒超时，从批准后开始算。
- 取消或超时会向 MCP 服务器发送取消通知。
- 图像、音频和资源等内容以摘要显示。

## 权限与审批 {#permissions}

| Runner 档位 | 审批模式 | 本地 MCP 调用 |
| --- | --- | --- |
| 只读 | 任意 | 拒绝 |
| 根目录内可写 | 逐条审批 | 每次审批 |
| 根目录内可写 | 自动执行 | 只有标了 `readOnlyHint: true` 的工具直接运行，其余审批 |
| 完全访问 | 任意 | 直接运行 |

审批卡片显示 Runner、MCP 服务器、工具名和参数，批准只对这一次调用生效。

{: .warning }
本地 MCP 进程由本地配置启动，没有操作系统沙箱。上面的权限和审批约束的是 Agent 发出的调用，工具的只读标记是防误操作的护栏。

把浏览器配置成本地 MCP 见[浏览器](browser.md)，操作桌面应用见[桌面操作](desktop.md)。
