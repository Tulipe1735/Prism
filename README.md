# Prism

[English](README.en.md) | 简体中文

多用户网页 Agent 服务。在手机或电脑浏览器打开工作台，Agent 在服务端运行，通过你在自己电脑上连接的 Runner，在 Windows
PowerShell 或 WSL bash 中执行命令与文件操作；能力来自内置工具、MCP 与 skills。

**文档：<https://tulipe1735.github.io/Prism/>**

- [部署与连接](https://tulipe1735.github.io/Prism/deploy.html)：启动服务端与工作台，连接 Runner
- [权限与审批](https://tulipe1735.github.io/Prism/guide/permissions.html)：Agent 在你电脑上能做什么
- [项目状态](https://tulipe1735.github.io/Prism/status.html)：里程碑与验收情况
- [决策记录](docs/adr/)

## 组成

| 位置                | 内容                                           |
| ------------------- | ---------------------------------------------- |
| `apps/web`          | Next.js 工作台，手机布局优先                   |
| `apps/server`       | 服务端：Agent 循环、会话、密钥、Runner 中继    |
| `apps/runner`       | Go Runner，npm 包为 `@tulipe1735/prism-runner` |
| `packages/protocol` | 三端共用的 zod 协议                            |

## 安全

Runner 会在你的电脑上执行 Agent 发来的命令。只把 Runner 连接到你信任的 Prism 服务端，并先读[权限与审批](https://tulipe1735.github.io/Prism/guide/permissions.html)。

## 许可

MIT License。
