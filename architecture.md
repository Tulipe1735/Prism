---
title: 架构
nav_order: 3
---

# 架构
{: .no_toc }

1. TOC
{:toc}

## 组成

| 位置 | 内容 | 部署 |
| --- | --- | --- |
| `apps/web` | Next.js（App Router）工作台，手机布局优先 | Vercel 或任意 Node 主机 |
| `apps/server` | 服务端：Agent 循环、会话、密钥、Runner 中继 | 单实例 |
| `apps/runner` | Go 编写的 Runner，npm 包 `@tulipe1735/prism-runner` 负责启动 | 用户电脑 |
| `packages/protocol` | 服务端 ↔ Runner、服务端 ↔ 工作台的 zod 协议 | 被其余三处引用 |

```mermaid
flowchart LR
    subgraph 浏览器
        W[工作台<br/>apps/web]
    end
    subgraph 服务端
        S[Agent 循环<br/>apps/server]
        DB[(Postgres)]
    end
    subgraph 你的电脑
        R1[Runner<br/>Windows PowerShell]
        R2[Runner<br/>WSL bash]
        MCP[本地 MCP 服务器]
    end
    LLM[OpenAI 兼容模型]
    RM[远程 MCP]
    W -- HTTP + SSE --> S
    S --- DB
    S -- Chat Completions --> LLM
    S -- Streamable HTTP --> RM
    R1 -- WebSocket（出站） --> S
    R2 -- WebSocket（出站） --> S
    R1 --- MCP
```

- 工作台直接用 HTTP + SSE 连服务端，不经过 Next.js 的 API 路由转发。
- Runner 主动出站，用 WebSocket 连服务端。
- 存储只有 Postgres。Runner 连接保存在服务端进程内存里，不用 Redis，也不水平扩展。
- 登录用服务端自托管的 Better Auth：邮箱加密码，只能凭服务端命令行生成的邀请链接注册。见 [ADR 0006](reference/adr.md)。
- 模型只支持 OpenAI 兼容的 Chat Completions。用户自带 Base URL、模型名和模型密钥，Prism 不代付费用。

## Runner

一个 Runner 对应一个环境和一种 shell：Windows 用 PowerShell（优先 `pwsh`，否则 Windows PowerShell 5.1），WSL 和 Linux 用 bash，macOS 也支持。

- `prism-runner connect` 在终端显示设备码，用户在已登录的工作台确认后，Runner 拿到只属于自己的令牌。用户可以在工作台吊销令牌，吊销后 Runner 立即断开。
- 首次连接时在终端交互式选择根目录和档位，配置保存在 `~/.prism-runner/`。
- 每个工具调用都带 `runner` 参数，工作目录 `cwd` 落在该 Runner 的根目录内。搜索、列目录都通过 shell 完成。
- `run_command` 的输出流式推到工作台。取消会结束整个进程树，超时由 Runner 执行。
- 选中的 Runner 离线时，调用返回明确的错误，不会改派到别的 Runner。

Runner 是 Go 二进制，npm 包只是启动器，见 [ADR 0003](reference/adr.md)。

## 信任边界

服务端能触达每一台在线的 Runner，所以安全由 Runner 自己把关。

- Runner 持有自己的权限范围：根目录、档位和额外可写目录。只有那台电脑上的用户能改。服务端只能切换 Runner 的审批模式。
- Runner 在执行前用 `packages/protocol` 校验服务端发来的每条消息，并把每个文件路径解析到根目录下。
- 在支持的系统上，Runner 对「根目录内可写」档位的命令施加操作系统级写入限制；不支持时会报告。高风险命令判定只是护栏。详见[权限与审批](guide/permissions.md)。
- 模型密钥和远程 MCP 的 OAuth 令牌加密保存在服务端，不离开服务端。返回给浏览器的只有「是否已设置」。
- `web_fetch` 拒绝私有地址和云元数据地址，每次重定向后重新检查。
- Skill 里的脚本被当作不可信代码，只能经 `run_command`、按 Runner 的审批模式执行。
- 每个用户只能触达自己的 Runner、会话、Skill 和密钥。

## Agent 运行时

- 只有一个 Agent 循环。碰机器的工具都显式指定 `runner`。
- 模型交互、工具分发、审批、错误上报和终止是分开的步骤，各自产出结构化事件和可机器检查的结果。
- Agent 的上下文里有在线 Runner 列表（名称、环境、shell、根目录）和已启用 Skill 的索引。
- 会话属于账号，不绑定目录或 Runner。会话日志保留父子树，压缩不删原始条目。见[会话与指令文件](guide/sessions.md)。

## 为什么不是桌面应用

Prism 最早是 Electron 桌面工作台（停在 v0.6.1），后来重写为网页服务，好让一个会话调度多台机器，并在手机上继续。取舍见 [ADR 0001](reference/adr.md)。
