---
title: 决策记录（ADR）
parent: 参考
nav_order: 2
---

# 决策记录（ADR）

ADR 记录那些不看理由就会显得奇怪的决定：难以撤回、出乎意料、并且是真实取舍的结果。全文保存在仓库的 [`docs/adr/`](https://github.com/Tulipe1735/Prism/tree/main/docs/adr)。

| 编号 | 决定 | 相关页面 |
| --- | --- | --- |
| [0001](https://github.com/Tulipe1735/Prism/blob/main/docs/adr/0001-cloud-agent-loop-with-local-runners.md) | 云端 Agent 循环加本地 Runner，取代本地内核加 Electron 工作台 | [架构](../architecture.md) |
| [0002](https://github.com/Tulipe1735/Prism/blob/main/docs/adr/0002-skills-live-in-the-account.md) | Skill 安装在用户账号里，所有设备共享 | [Skills](../guide/web.md#skills) |
| [0003](https://github.com/Tulipe1735/Prism/blob/main/docs/adr/0003-native-go-runner-with-npm-launcher.md) | Runner 用 Go 二进制，由 npm 启动器分发 | [部署与连接](../deploy.md) |
| [0004](https://github.com/Tulipe1735/Prism/blob/main/docs/adr/0004-root-write-command-sandbox.md) | 「根目录内可写」的命令用 Landlock 和 Seatbelt 限制写入 | [命令沙箱](../guide/permissions.md#sandbox) |
| [0005](https://github.com/Tulipe1735/Prism/blob/main/docs/adr/0005-browser-through-agent-browser-mcp.md) | 浏览器能力通过 agent-browser 作为 Runner 本地 MCP 接入 | [浏览器](../guide/browser.md) |
| [0006](https://github.com/Tulipe1735/Prism/blob/main/docs/adr/0006-self-hosted-auth-with-better-auth.md) | 登录改用服务端自托管的 Better Auth，凭邀请链接注册 | [部署与连接](../deploy.md) |
| [0007](https://github.com/Tulipe1735/Prism/blob/main/docs/adr/0007-desktop-through-agent-desktop-mcp.md) | 桌面操作通过 agent-desktop 作为本地 MCP 接入，工具由本机清单限定 | [桌面操作](../guide/desktop.md) |
| [0008](https://github.com/Tulipe1735/Prism/blob/main/docs/adr/0008-cli-anything-through-run-command.md) | CLI-Anything 经 Runner 的 `run_command` 使用 | [CLI-Anything](../guide/cli-anything.md) |
