# 在 Runner 上使用浏览器

Runner 通过 [agent-browser](https://github.com/vercel-labs/agent-browser)
操作浏览器。agent-browser 作为一台[本地 MCP 服务器](runner-mcp.md)运行，浏览器调用的审批与工作台显示和其他本地 MCP 调用相同。为什么这样接入见
[ADR 0005](../adr/0005-browser-through-agent-browser-mcp.md)。

## 安装

在运行 Runner 的环境中安装 agent-browser 和浏览器。Windows PowerShell 与 WSL 各装一份：

```bash
npm install -g agent-browser
agent-browser install
```

`agent-browser install` 下载 Chrome for Testing。在 WSL 等 Linux 环境中，改用
`agent-browser install --with-deps`，同时安装浏览器需要的系统库。

## 配置

在 `~/.prism-runner/mcp.json` 中加入：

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

然后重启 Runner。工作台的 Runner 面板会在这台 Runner 下显示 `browser` 和 33 个工具。

- `AGENT_BROWSER_CONTENT_BOUNDARIES`
  给网页来源的输出加上随机标记，帮助模型区分网页文字与工具结果。
- 浏览器默认无界面运行。想看到浏览器窗口，在 `env` 中加入
  `"AGENT_BROWSER_HEADED": "1"`。
- 不要加
  `--tools all`。它有 161 个工具，超过 Runner 每台 MCP 服务器 128 个的上限，服务器会显示为连接失败。

## 在会话中使用

告诉 Agent 用哪个 Runner 打开网页，例如「用 Windows Runner 上的 `browser`
打开 example.com，读一下页面上的链接」。Agent 打开网页后读取快照，快照中每个可操作元素带一个引用，如
`@e1`。Agent 对引用点击或输入，再读一次快照核对结果。

一个 Runner 上的所有会话共用同一个浏览器。截图只在工作台显示为摘要，模型通过文字快照理解页面。

## 使用已登录的 Chrome

要读取需要登录的页面，让 agent-browser 接管你正在使用的 Chrome：

1. 使用 Chrome 144 或更新版本，打开 `chrome://inspect/#remote-debugging`，开启远程调试。
2. 在 `mcp.json` 的 `browser` 的 `env` 中加入
   `"AGENT_BROWSER_AUTO_CONNECT": "1"`，然后重启 Runner。
3. Agent 第一次操作浏览器时，Chrome 弹窗请求允许远程调试。20 秒内点击允许。

Runner 和 Chrome 必须在同一环境：Windows 上的 Chrome 由 PowerShell Runner 接管，WSL
Runner 接管不到。模型无法通过工具参数切换到你的 Chrome，是否接管只由这份本机配置决定。

接管后，Agent 能操作所有已登录的网站，也不能再用域名白名单限制访问范围。只在需要登录态时开启，用完后从配置中删除并重启 Runner。

## 审批与安全

浏览器调用按 [本地 MCP 的权限规则](runner-mcp.md#权限与审批) 审批：

- 只读档位拒绝所有浏览器调用。
- 根目录内可写档位的自动执行模式只直接运行读取类工具，例如快照、读取网址和文字。打开网页、点击、输入和执行 JavaScript 每次都要审批。
- 要连续浏览、不逐步审批，需要把 Runner 设为完全访问档位，此时命令也不再审批。

agent-browser 和它启动的浏览器不在[命令沙箱](runner-sandbox.md)内。浏览器能打开
`file://`
地址读到根目录以外的文件，截图能写入任意路径。审批卡片显示完整参数，批准前核对网址和路径。
