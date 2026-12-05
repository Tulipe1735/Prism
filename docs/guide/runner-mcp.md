# 在 Runner 上使用本地 MCP

## 配置 stdio 服务器

在运行 Runner 的环境中创建 `~/.prism-runner/mcp.json`。Windows
PowerShell 和 WSL 各自读取自己的用户目录。配置改动后重启 Runner。

下面的例子用 Python 启动一个自写的 MCP 服务器。先在要运行它的 Python 环境里安装
`mcp`，再把 `notes_mcp.py` 保存到 Runner 的根目录：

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

在 `mcp.json` 中填入：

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

`args` 和 `env` 可省略。`command`
可以是可执行文件的绝对路径，也可以是 Runner 的 PATH 上的命令。服务器在 Runner 的根目录中启动，继承 Runner 的环境，再应用
`env` 中的值。只添加你信任的服务器。

要只让 Agent 使用服务器的一部分工具，在这一项中加入 `tools`，列出工具名，例如
`"tools": ["workspace_label"]`。Runner 只报告和调用列出的工具，其余工具在任何档位下都无法调用。列出的工具服务器没有提供时，这台服务器显示为连接失败，并给出这个工具名。

## 查看状态与调用工具

Runner 上线后会报告本地 MCP 的状态和工具列表。工作台的 Runner 面板在每台在线 Runner 下列出服务器、工具数量和失败原因。缺少配置文件表示没有本地 MCP 服务器。配置无效、服务器启动失败或进程退出时，Runner 保持在线，并报告相应错误。一次配置最多支持 16 台 MCP 服务器，每台最多报告 64 个工具；工具更多的服务器用
`tools` 列出要用的工具。

在会话里告诉 Agent 使用哪个 Runner 和 MCP 服务器，例如「用 WSL Runner 上 `notes` 的
`workspace_label`
读取标签」。调用只发往选中的 Runner。执行默认超时为 120 秒，从批准后开始计算。取消或超时会向 MCP 服务器发送取消通知。图像、音频和资源等内容会以摘要显示。

## 权限与审批

| Runner 档位  | 审批模式 | 本地 MCP 调用                                          |
| ------------ | -------- | ------------------------------------------------------ |
| 只读         | 任意     | 拒绝调用                                               |
| 根目录内可写 | 逐条审批 | 每次审批                                               |
| 根目录内可写 | 自动执行 | 仅标有 `readOnlyHint: true` 的工具直接运行，其余需审批 |
| 完全访问     | 任意     | 直接运行                                               |

审批显示 Runner、MCP 服务器、工具名称和参数，批准只对这一次调用生效。服务器由本地配置启动，上述权限和审批约束的是 Agent 发出的工具调用。本地 MCP 进程没有操作系统沙箱，其工具的只读标记是防误操作的护栏。对
`run_command` 的平台和档位限制见 [Runner 命令沙箱](runner-sandbox.md)。

把浏览器配置为本地 MCP 服务器见
[在 Runner 上使用浏览器](runner-browser.md)，操作桌面应用见
[在 Runner 上操作桌面](runner-desktop.md)。
