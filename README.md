# Prism

[English](README.en.md) | 简体中文

多用户网页 Agent 服务。在手机或电脑浏览器打开工作台，Agent 在服务端运行，通过你在自己电脑上连接的 Runner，在 Windows
PowerShell 或 WSL bash 中执行命令与文件操作；能力来自内置工具、MCP 与 skills。

**文档：<https://tulipe1735.github.io/Prism/>**

## 快速开始

需要 Node.js 22.18+、pnpm、Go 1.24+ 和一个 Postgres 数据库。

```sh
git clone https://github.com/Tulipe1735/Prism.git && cd Prism
pnpm install --frozen-lockfile
cp apps/server/.env.example apps/server/.env    # 填 DATABASE_URL，并用 openssl rand -base64 32 生成两个密钥
cp apps/web/.env.example apps/web/.env.local

# 两个终端分别启动服务端（:8787）和工作台（:3000）
pnpm --filter @prism/server exec node --env-file=.env src/main.ts
pnpm --filter @prism/web dev

# 生成邀请链接，在浏览器打开并注册
pnpm --filter @prism/server invite you@example.com

# 构建并连接 Runner：按提示选根目录和档位，再到工作台确认设备码
pnpm --filter @tulipe1735/prism-runner build
./apps/runner/dist/prism-runner connect --server http://localhost:8787
```

登录后在工作台「设置」填 OpenAI 兼容的 Base
URL、模型名和模型密钥，就可以对话。手机访问、发布包和登录后自动连接，见[部署与连接](https://tulipe1735.github.io/Prism/docs/deploy/)。

### 让编程 Agent 一键配置

把下面的提示词发给你电脑上的编程 Agent（Claude
Code、Codex 等），在 WSL、Linux 或 macOS 的终端里运行。需要你登录或确认时，它会停下来等你。

```text
帮我在这台电脑上从源码跑起 Prism，并连上一个 Runner。按顺序做，每步做完告诉我结果；需要我操作的地方停下来等我。

1. 检查 git、Node.js 22.18 或更新版本、pnpm、Go 1.24 或更新版本和 openssl。缺什么就告诉我怎么装，不要自己用 sudo 安装。
2. 把 https://github.com/Tulipe1735/Prism 克隆到 ~/prism（已存在就跳过），在仓库根目录运行 pnpm install --frozen-lockfile。
3. 准备 Postgres。本机有 Docker 时运行：
   docker run -d --name prism-postgres -e POSTGRES_USER=prism -e POSTGRES_PASSWORD=prism -e POSTGRES_DB=prism -p 5432:5432 postgres:16
   容器已存在就用 docker start prism-postgres。没有 Docker 时问我数据库连接串。
4. 把 apps/server/.env.example 复制为 apps/server/.env，用 openssl rand -base64 32 分别生成 PRISM_SECRET_KEY 和 PRISM_AUTH_SECRET 填进去；把 apps/web/.env.example 复制为 apps/web/.env.local。其余保持默认。已有的 .env 不要覆盖。
5. 在后台启动服务端和工作台，日志分别写到 ~/prism/server.log 和 ~/prism/web.log：
   pnpm --filter @prism/server exec node --env-file=.env src/main.ts
   pnpm --filter @prism/web dev
   等到 http://localhost:8787 和 http://localhost:3000 都能访问。
6. 问我的邮箱，运行 pnpm --filter @prism/server invite <我的邮箱> 生成邀请链接发给我。等我在浏览器里注册并登录后再继续。
7. 运行 pnpm --filter @tulipe1735/prism-runner build 构建 Runner。问我 Runner 的根目录（默认 ~/prism-workspace，不存在就创建）和档位（默认 root-write），然后在后台启动，并把答案通过标准输入交给它：
   printf '%s\n%s\n' "<根目录的绝对路径>" "<档位>" | ./apps/runner/dist/prism-runner connect --server http://localhost:8787 > ~/prism/runner.log 2>&1
8. 从 ~/prism/runner.log 里找到设备码链接和代码发给我，等我在工作台确认。日志出现 Connected to 之后告诉我：在工作台「设置」里填模型的 Base URL、模型名和模型密钥，就可以开始对话。
```

## 组成

| 位置                | 内容                                           |
| ------------------- | ---------------------------------------------- |
| `apps/web`          | Next.js 工作台，手机布局优先                   |
| `apps/server`       | 服务端：Agent 循环、会话、密钥、Runner 中继    |
| `apps/runner`       | Go Runner，npm 包为 `@tulipe1735/prism-runner` |
| `packages/protocol` | 三端共用的 zod 协议                            |

设计决策见 [docs/adr/](docs/adr/)。

## 安全

Runner 会在你的电脑上执行 Agent 发来的命令。只把 Runner 连接到你信任的 Prism 服务端，并先读[权限与审批](https://tulipe1735.github.io/Prism/docs/guide/permissions/)。

## 许可

MIT License。
