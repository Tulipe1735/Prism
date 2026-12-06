---
title: 首页
nav_order: 1
permalink: /
---

# Prism

Prism 是一个多用户的网页 Agent 服务。你在手机或电脑浏览器里打开工作台，Agent 在服务端运行，再通过你在自己电脑上连接的 Runner，在 Windows PowerShell 或 WSL bash 里执行命令和文件操作。

{: .note }
项目已进入收尾阶段，M1–M8 都已实现。各里程碑的验收情况见[项目状态](status.md)。

## 一次请求怎么走

```mermaid
sequenceDiagram
    participant U as 工作台（浏览器）
    participant S as 服务端（Agent 循环）
    participant M as 模型
    participant R as Runner（你的电脑）
    U->>S: 发送消息（HTTP）
    S->>M: 会话上下文 + 在线 Runner 列表
    M-->>S: 工具调用 run_command，runner = WSL
    S-->>U: 审批卡片（SSE）
    U->>S: 批准
    S->>R: 执行命令（WebSocket）
    R-->>S: 流式输出
    S-->>U: 流式输出（SSE）
    S->>M: 工具结果
    M-->>S: 回复
    S-->>U: 回复
```

Runner 主动连接服务端，所以你的电脑不需要开放任何端口。Runner 在本地决定自己的权限范围，服务端改不了。

## 能做什么

| 能力 | 在哪里跑 | 说明 |
| --- | --- | --- |
| `run_command`、`read_file`、`write_file`、`edit_file` | Runner | 四个内置工具，每次调用都指定 Runner |
| 本地 MCP | Runner | 在 `~/.prism-runner/mcp.json` 里配置 stdio 服务器，见[本地 MCP](guide/runner-mcp.md) |
| 浏览器 | Runner | 通过 agent-browser，见[浏览器](guide/browser.md) |
| 桌面操作 | Runner | 通过 agent-desktop，见[桌面操作](guide/desktop.md) |
| CLI-Anything | Runner | 通过 `run_command` 调用，见 [CLI-Anything](guide/cli-anything.md) |
| 网页读取 `web_fetch` | 服务端 | 只读公开网页，见[网页、Skills 与远程 MCP](guide/web.md) |
| 远程 MCP | 服务端 | Streamable HTTP，支持 OAuth，见[网页、Skills 与远程 MCP](guide/web.md#remote-mcp) |
| Skills | 账号 | 从 GitHub、npm 或 Runner 导入，见[网页、Skills 与远程 MCP](guide/web.md#skills) |

## 从哪里读起

- 想自己跑起来：[部署与连接](deploy.md)
- 想知道它怎么搭的：[架构](architecture.md)
- 担心 Agent 在你电脑上乱来：[权限与审批](guide/permissions.md)
- 想看为什么这样设计：[决策记录（ADR）](reference/adr.md)
- 想改代码：[开发](development.md)
