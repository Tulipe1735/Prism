---
title: 浏览器
parent: 使用指南
nav_order: 5
---

# 在 Runner 上使用浏览器
{: .no_toc }

Runner 通过 [agent-browser](https://github.com/vercel-labs/agent-browser) 操作浏览器。agent-browser 作为一台[本地 MCP 服务器](runner-mcp.md)运行，审批和工作台显示与其他本地 MCP 调用相同。为什么这样接入见 [ADR 0005](../reference/adr.md)。

1. TOC
{:toc}

## 安装

在 Runner 所在环境安装 agent-browser 和浏览器。Windows PowerShell 和 WSL 各装一份：

```bash
npm install -g agent-browser
agent-browser install
```

`agent-browser install` 会下载 Chrome for Testing。在 WSL 等 Linux 环境里改用 `agent-browser install --with-deps`，顺带安装浏览器需要的系统库。

## 配置

在 `~/.prism-runner/mcp.json` 里加入：

```json
{
  "mcpServers": {
    "browser": {
      "command": "agent-browser",
      "args": ["mcp"],
      "env": { "AGENT_BROWSER_CONTENT_BOUNDARIES": "1" }
    }
  }
}
```

重启 Runner 后，工作台的 Runner 面板会在这台 Runner 下显示 `browser` 和 33 个工具。

- `AGENT_BROWSER_CONTENT_BOUNDARIES` 给网页来源的输出加随机标记，帮助模型区分网页文字和工具结果。
- 浏览器默认无界面运行。想看到窗口，在 `env` 里加 `"AGENT_BROWSER_HEADED": "1"`。
- 不要加 `--tools all`。它有 161 个工具，超过每台服务器 64 个的上限，服务器会显示为连接失败。

## 在会话里使用

告诉 Agent 用哪台 Runner 打开网页，例如「用 Windows Runner 上的 `browser` 打开 example.com，读一下页面上的链接」。

Agent 打开网页后读取快照，快照里每个可操作元素带一个引用，例如 `@e1`。Agent 对引用点击或输入，再读一次快照核对结果。

- 一台 Runner 上的所有会话共用同一个浏览器。
- 截图在工作台只显示摘要，模型通过文字快照理解页面。

## 使用已登录的 Chrome

要读需要登录的页面，让 agent-browser 接管你正在用的 Chrome：

1. 用 Chrome 144 或更新版本，打开 `chrome://inspect/#remote-debugging`，开启远程调试。
2. 在 `mcp.json` 的 `browser` 的 `env` 里加 `"AGENT_BROWSER_AUTO_CONNECT": "1"`，重启 Runner。
3. Agent 第一次操作浏览器时，Chrome 会弹窗请求允许远程调试，20 秒内点允许。

Runner 和 Chrome 必须在同一环境：Windows 上的 Chrome 由 PowerShell Runner 接管，WSL Runner 接管不到。模型无法通过工具参数切到你的 Chrome，是否接管只由这份本机配置决定。

{: .warning }
接管后，Agent 能操作所有已登录的网站，也无法再用域名白名单限制范围。只在需要登录态时开启，用完从配置里删掉并重启 Runner。

## 审批与安全

浏览器调用按[本地 MCP 的权限规则](runner-mcp.md#permissions)审批：

- 只读档位拒绝所有浏览器调用。
- 根目录内可写档位的自动执行模式只直接运行读取类工具，例如快照、读取网址和文字。打开网页、点击、输入和执行 JavaScript 每次都要审批。
- 想连续浏览不逐步审批，要把 Runner 设成完全访问，此时命令也不再审批。

agent-browser 和它启动的浏览器不在[命令沙箱](permissions.md#sandbox)内。浏览器能打开 `file://` 地址读到根目录外的文件，截图能写到任意路径。审批卡片显示完整参数，批准前核对网址和路径。
