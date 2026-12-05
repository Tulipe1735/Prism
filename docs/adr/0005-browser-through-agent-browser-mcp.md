# 浏览器能力通过 agent-browser 作为 Runner 本地 MCP 服务器接入

Runner 不内置浏览器工具。用户在 `~/.prism-runner/mcp.json` 中把
[agent-browser](https://github.com/vercel-labs/agent-browser) 配置为本地 stdio
MCP 服务器（`agent-browser mcp`），浏览器调用沿用 M3 的
`mcp_call`、审批规则和工作台显示。需要登录态的页面由用户在同一配置中设置
`AGENT_BROWSER_AUTO_CONNECT=1`，让 agent-browser 接管用户正在使用的 Chrome，不开发 Chrome 扩展。

原型在 Linux 上用 Runner 所用的 Go MCP SDK v1.4.0 连接 agent-browser 0.45.0。默认的
`core` 工具集有 33 个工具，低于 Runner 每台服务器 64 个的上限；其中 12 个带
`readOnlyHint`，包括 `snapshot`、`read` 和 `get_*`，打开、点击、输入和 `eval`
不带。打开 example.com、读取快照、按引用 `@e1`
点击、读取跳转后的 URL 和关闭浏览器均成功，快照和动作结果都在 Runner 的输出上限之内。工具参数不能设置
`--auto-connect`、`--cdp`、`--profile`、`--executable-path`、`--allow-file-access` 和
`--action-policy`，因此是否接管用户的 Chrome 只能由本机配置决定。

其他方案：

- 找回 `v0.6.1`
  的浏览器代码：它基于 TypeScript 和 Playwright，而 Runner 已是 Go 二进制（见
  [ADR 0003](0003-native-go-runner-with-npm-launcher.md)）。
- 在 Go 中用 chromedp 自写：需要重新实现元素引用、可操作性检查、等待和页面内容标记，agent-browser 已提供这些能力并持续维护。
- Runner 把 agent-browser 包装成内置工具：需要另写协议、审批和工作台卡片，与 M3 已有的路径重复。
- Chrome 扩展：需要商店分发和单独的连接与授权通道。Chrome 144 起可以在
  `chrome://inspect/#remote-debugging`
  为正在使用的浏览器开启远程调试，首次连接时由浏览器弹窗确认，登录态由浏览器自身授权。

## 后果

- Runner、协议和服务端不需要为浏览器改代码。M6 交付的是配置指南和实机验收。
- 审批完全沿用 M3：根目录内可写档位的自动执行模式只直接运行只读工具，打开网页、点击和输入每次都要审批；要连续浏览不经审批，只能用完全访问档位。按动作类别放宽审批留待实际使用后再定。
- agent-browser 进程和它启动的浏览器不在命令沙箱内。浏览器能打开 `file://`
  页面，读到根目录以外的本地文件；截图可以写入根目录以外的任意路径。这些工具不带
  `readOnlyHint`，在自动执行模式下需要审批，审批卡片显示完整参数。
- 接管用户的 Chrome 时，Agent 可以操作所有已登录的网站，且 agent-browser 不允许同时用
  `--allowed-domains` 限制域名。页面文字可能含提示注入；配置中开启
  `AGENT_BROWSER_CONTENT_BOUNDARIES=1`，让页面来源的输出带上随机标记。
- 一个 Runner 上的所有会话默认共用同一个浏览器会话；工具的 `session`
  参数可以隔离，但由模型选择。截图作为 MCP 图片只以摘要显示，模型依靠文字快照理解页面。`--tools all`
  有 161 个工具，超过 Runner 上限，只能使用 `core` 或组合后不超过 64 个的工具集。
- 接管用户的 Chrome 需要 Runner 与 Chrome 在同一环境：Windows 上的 Chrome 由 PowerShell
  Runner 接管，WSL Runner 只能使用 WSL 内安装的浏览器。
