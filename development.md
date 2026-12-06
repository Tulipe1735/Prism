---
title: 开发
nav_order: 7
---

# 开发
{: .no_toc }

1. TOC
{:toc}

## 仓库结构

```text
apps/
  web/        Next.js 工作台
  server/     服务端：Agent 循环、会话、密钥、Runner 中继
  runner/     Runner：native/ 是 Go 实现，launcher.mjs 是 npm 启动器
packages/
  protocol/   zod 协议，三端共用
docs/adr/     决策记录
AGENTS.md     给编程 Agent 的工程约束
```

文档站（就是你在看的这个）在 `gh-pages` 分支，用 Jekyll 和 just-the-docs 构建。在主仓库旁边检出：

```sh
git worktree add ../prism-docs gh-pages
```

## 环境

- Node.js 22.18.0 或更新版本，pnpm 9。
- Go 1.24 或更新版本，用于构建和测试 Runner。
- Postgres，用于运行服务端和服务端测试。

## 常用命令

在仓库根目录运行：

| 命令 | 作用 |
| --- | --- |
| `pnpm typecheck` | 所有包的类型检查 |
| `pnpm lint` | ESLint |
| `pnpm format:check` | Prettier 检查；`pnpm format` 直接改写 |
| `pnpm test` | 先核对 Runner 协议 schema，再跑 Go 测试和 Vitest |
| `pnpm build` | 构建所有包 |
| `pnpm runner:schema` | 由 `packages/protocol` 重新生成 Runner 用的 schema；加 `--check` 只核对 |

## 改动约定

- 接口变了，协议 schema、调用方和文档一起改。
- 删掉过时的内部 API 和路径，不留兼容层。
- 选能完整满足需求的最简单实现，优先用已有依赖和成熟的库。
- Server、Runner、web 和 protocol 各管各的职责。
- 难以撤回、出乎意料、并且是真实取舍结果的决定，写一篇 ADR 放进 `docs/adr/`。

## 测试边界

不只测成功路径。改 Runner、协议或审批时，覆盖：

- 根目录约束
- 高风险命令判定
- 两种审批模式
- Runner 离线报错
- 取消和超时
- 令牌吊销
- 跨用户隔离（用户 A 触达不到用户 B 的 Runner）

## 用到的术语

命名代码、文档、测试和 issue 时用[术语表](reference/glossary.md)里的词。
