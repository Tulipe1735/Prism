# 重写计划

Prism 正在 `rewrite` 分支上从桌面工作台重写为多用户网页服务；`main` 停在
`v0.6.1`。为什么这样做见 [ADR 0001](adr/0001-cloud-agent-loop-with-local-runners.md) 与
[ADR 0002](adr/0002-skills-live-in-the-account.md)，术语见
[GLOSSARY.md](../GLOSSARY.md)。本文描述目标与里程碑；已实现的行为写进对应的指南或参考文档，并从这里删掉相应条目。

## 目标结构

| 位置                | 内容                                        | 部署                 |
| ------------------- | ------------------------------------------- | -------------------- |
| `apps/web`          | Next.js（App Router）工作台，手机布局优先   | Vercel               |
| `apps/server`       | 服务端：Agent 循环、会话、密钥、Runner 中继 | Railway，单实例      |
| `apps/runner`       | Runner，发布为 `@tulipe1735/prism-runner`   | 用户电脑，`npx` 运行 |
| `packages/protocol` | 服务端 ↔ Runner、服务端 ↔ 工作台的 zod 协议 | 被其余三处引用       |

- 工作台直接以 HTTP + SSE 连接服务端，不经 Next.js API 路由转发。
- 服务端与 Runner 之间使用 WebSocket；Runner 主动出站连接。
- 存储只有 Postgres；Runner 连接保存在服务端进程内存中，不引入 Redis，不水平扩展。
- 登录使用 Clerk，第一版只开放邀请注册。

## 删除与找回

M1 第一步一次性删除旧产品，不保留兼容层：

- `src/`、`tests/`、`plugins/`、`packages/`（plugin-sdk、plugin-manager、runtime）、`patches/`、`scripts/`、`commands/`、`skills/`
- `docs/guide`、`docs/reference`、`docs/develop`、`docs/README.md`，以及 `docs/agents`
  中指向它们的说明
- `opencode.json`、`tsup.config.ts`，以及只服务旧产品的依赖：electron 相关、cordis、playwright、node-pty、xterm、chrome-remote-interface、@clerk/electron
- 旧 npm 包 `@tulipe1735/prism` 在 M1 合并后标记为 deprecated

以下内容在需要时从 `v0.6.1` 找回参考，而不是现在保留：

| 内容                                | 旧位置                                    | 何时需要                 |
| ----------------------------------- | ----------------------------------------- | ------------------------ |
| 会话日志树（`id`/`parentId`）与压缩 | `src/kernel/session*.ts`、`compaction.ts` | M1（语义继承，代码重写） |
| DeepSeek 思考内容回传               | `src/kernel/model.ts`                     | M1                       |
| 网页抓取与正文提取                  | `src/web/`                                | M2                       |
| 浏览器观察、目标引用、输入回执      | `src/browser/`、`src/kernel/browser/`     | M6                       |

[DeepSeek 接入说明](models/deepseek-flash.md) 中的 API 事实仍然有效；其中关于
`src/kernel` 的描述属于旧实现，写模型客户端时一并更新。

## Runner

- 一个 Runner 对应一个环境与一种 shell：Windows 为 PowerShell（优先 `pwsh`，否则 Windows
  PowerShell 5.1），WSL 为 bash，之后 macOS。
- `npx @tulipe1735/prism-runner connect`：终端显示设备码，用户在已登录的工作台确认；Runner 获得只属于自己的令牌，用户可在工作台吊销，吊销后立即断开。首次运行在本地交互式设定根目录与档位，配置保存在
  `~/.prism-runner/`。
- 工具（与 pi 相同的四个）：`run_command`、`read_file`、`write_file`、`edit_file`。每次调用都带
  `runner`，工作目录 `cwd` 位于该 Runner 的根目录内。搜索与列目录通过 shell 完成。
- `run_command` 的输出流式推送到工作台；取消会结束整个进程树；超时由 Runner 执行。
- 选中的 Runner 离线时调用返回明确错误，不改派到其他 Runner。

### 权限

档位只能在 Runner 本地设定，是上限；审批模式在工作台按 Runner 切换，默认逐条审批。

| 档位         | 文件工具                   | 命令                                             |
| ------------ | -------------------------- | ------------------------------------------------ |
| 只读         | 只读根目录内               | 拒绝                                             |
| 根目录内可写 | 根目录内读写，根目录外拒绝 | 逐条审批：每条审批；自动执行：只有高风险命令审批 |
| 完全访问     | 不限                       | 不审批                                           |

高风险命令由 Runner 判定：递归删除或移动（`rm -r`、`Remove-Item -Recurse`、覆盖式
`mv`）、提权（`sudo`、`runas`）、安装或卸载系统软件包、命令中写出根目录以外的路径。git 操作与无法解析的命令不计入。判定命中时请求审批，不直接拒绝。文档必须写明：命令没有沙箱，这套判定是防误操作的护栏，不是安全边界。

## 服务端

- 模型：M1 只支持 OpenAI 兼容的 Chat Completions。用户在工作台填写 Base
  URL、key 与模型名；key 加密保存，任何接口都不向前端返回明文。
- 会话属于账号，不绑定目录或 Runner。Agent 上下文包含在线 Runner 列表（名称、环境、shell、根目录）与已启用 skill 的索引。
- 指令文件：Agent 首次进入某个目录时，加载从该 Runner 根目录到该目录路径上的全部 AGENTS.md。
- 审批卡片显示 Runner、`cwd` 与命令；授权只生效一次。

## 里程碑

### M1：远程执行闭环

验收（全部满足才合并回 `main`）：

1. 受邀用户在手机 Safari 与电脑 Chrome 上用 Clerk 登录。
2. 填写 OpenAI 兼容的 Base URL、key、模型名；key 加密保存，接口不返回明文。
3. 工作台给出
   `npx @tulipe1735/prism-runner connect`；设备码绑定；本地交互式设定根目录与档位；Windows（PowerShell）与 WSL（bash）各一个 Runner 显示在线。
4. 会话中说“看看 WSL 里 prism 仓库最近的提交”：Agent 带 `runner` 调用
   `run_command`；审批卡片显示 Runner、`cwd`、命令；批准后流式显示输出，拒绝后 Agent 收到拒绝。
5. 切到自动执行后 `ls` 直接运行，`rm -r` 仍弹出审批。
6. `read_file`、`write_file`、`edit_file` 在根目录内可用，根目录外写入被 Runner 拒绝。
7. Runner 离线时返回明确错误；取消结束整个进程树；超时生效；吊销令牌后 Runner 立即断开。
8. 电脑上开始的会话，在手机上能看到完整历史并继续。
9. 协议 schema、高风险判定、根目录约束、审批流程、离线报错、令牌吊销、跨用户隔离（用户 A 无法触达用户 B 的 Runner）都有测试；类型检查、lint、测试全部通过。

### M2：jyywiki → Notion

- 服务端
  `web_fetch`：拒绝私有网段与元数据地址（`127/8`、`10/8`、`172.16/12`、`192.168/16`、`169.254/16`、IPv6 内网），每次重定向后重新校验，限制大小与超时。本机网页交给 Runner 上的
  `curl`。
- 入口：聊天中粘贴网址，或 `/new?url=<页面>`；桌面提供书签小工具。
- Skills 面板：安装、启用/停用、删除。GitHub 安装支持
  `owner/repo`、仓库链接与子目录链接；服务端下载对应 commit 的 tarball，在范围内找出所有
  `SKILL.md`，每个所在目录是一个 skill，多个时让用户勾选；校验 frontmatter 的 `name` 与
  `description`、单个 skill 不超过 5 MB、不收二进制可执行文件；记录来源、路径、commit
  SHA 与内容哈希，只有用户点更新才重新拉取；只支持公开仓库。带脚本的 skill 首次使用时同步到 Runner 的
  `~/.prism-runner/skills/<name>@<sha>/`。
- 远程 MCP 配置在账号中：支持 MCP 规范的 OAuth（含动态客户端注册，服务端作为客户端，令牌加密保存并自动刷新）与固定 Bearer
  Token；用 Notion 官方 MCP 验证。
- 验收：在 jyywiki 页面点书签小工具，新会话读取页面，按笔记 skill 整理，经 Notion
  MCP 写入并核对结果。

### M3：Runner 本地 MCP

stdio MCP（包括自写的 Python MCP）配置在
`~/.prism-runner/mcp.json`，由 Runner 启动；连接时上报工具列表，调用经 Runner 转发。

### M4：命令沙箱

先做 WSL 与 macOS，让根目录约束覆盖命令。

### M5：macOS Runner

### M6：浏览器能力与 Chrome 扩展

浏览器观察与动作迁入 Runner；Chrome 扩展用于需要登录态才能读取的页面。
