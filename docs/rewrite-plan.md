# 重写计划

Prism 正在从桌面工作台重写为多用户网页服务。桌面版停在 `v0.6.1`。为什么这样做见
[ADR 0001](adr/0001-cloud-agent-loop-with-local-runners.md) 、
[ADR 0002](adr/0002-skills-live-in-the-account.md)、
[ADR 0003](adr/0003-native-go-runner-with-npm-launcher.md) 与
[ADR 0004](adr/0004-root-write-command-sandbox.md)，术语见
[GLOSSARY.md](../GLOSSARY.md)。本文描述目标与里程碑；已实现的行为写进对应的指南或参考文档，并从这里删掉相应条目。

## 目标结构

| 位置                | 内容                                           | 部署            |
| ------------------- | ---------------------------------------------- | --------------- |
| `apps/web`          | Next.js（App Router）工作台，手机布局优先      | Vercel          |
| `apps/server`       | 服务端：Agent 循环、会话、密钥、Runner 中继    | Railway，单实例 |
| `apps/runner`       | Go Runner，npm 包为 `@tulipe1735/prism-runner` | 用户电脑        |
| `packages/protocol` | 服务端 ↔ Runner、服务端 ↔ 工作台的 zod 协议    | 被其余三处引用  |

- 工作台直接以 HTTP + SSE 连接服务端，不经 Next.js API 路由转发。
- 服务端与 Runner 之间使用 WebSocket；Runner 主动出站连接。
- 存储只有 Postgres；Runner 连接保存在服务端进程内存中，不引入 Redis，不水平扩展。
- 登录使用 Clerk，第一版只开放邀请注册。

## 删除

M1 第一步一次性删除旧产品，不保留兼容层：

- `src/`、`tests/`、`plugins/`、`packages/`（plugin-sdk、plugin-manager、runtime）、`patches/`、`scripts/`、`commands/`、`skills/`
- `docs/guide`、`docs/reference`、`docs/develop`、`docs/README.md`，以及 `docs/agents`
  中指向它们的说明
- `opencode.json`、`tsup.config.ts`，以及只服务旧产品的依赖：electron 相关、cordis、playwright、node-pty、xterm、chrome-remote-interface、@clerk/electron
- 旧 npm 包 `@tulipe1735/prism` 在 M1 正式验收后标记为 deprecated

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
`mv`）、提权（`sudo`、`runas`）、安装或卸载系统软件包、命令中写出根目录以外的路径。git 操作与无法解析的命令不计入。判定命中时请求审批，不直接拒绝。这套判定是防误操作的护栏。命令的操作系统写入约束见
[Runner 命令沙箱](guide/runner-sandbox.md)。

## 服务端

- 模型：M1 只支持 OpenAI 兼容的 Chat Completions。用户在工作台填写 Base
  URL、key 与模型名；key 加密保存，任何接口都不向前端返回明文。
- 会话属于账号，不绑定目录或 Runner。Agent 上下文包含在线 Runner 列表（名称、环境、shell、根目录）与已启用 skill 的索引。
- 审批卡片显示 Runner、`cwd` 与命令；授权只生效一次。

## 里程碑

### M1：远程执行闭环

GitHub 预发布提供实机验收用的源码和 Runner 安装包。M1 的完整验收条件如下：

1. 受邀用户在手机 Safari 与电脑 Chrome 上用 Clerk 登录。
2. 填写 OpenAI 兼容的 Base URL、key、模型名；key 加密保存，接口不返回明文。
3. 从工作台复制 Runner 安装和连接命令；设备码绑定；本地交互式设定根目录与档位；Windows（PowerShell）与 WSL（bash）各一个 Runner 显示在线。
4. 会话中说“看看 WSL 里 prism 仓库最近的提交”：Agent 带 `runner` 调用
   `run_command`；审批卡片显示 Runner、`cwd`、命令；批准后流式显示输出，拒绝后 Agent 收到拒绝。
5. 切到自动执行后 `ls` 直接运行，`rm -r` 仍弹出审批。
6. `read_file`、`write_file`、`edit_file` 在根目录内可用，根目录外写入被 Runner 拒绝。
7. Runner 离线时返回明确错误；取消结束整个进程树；超时生效；吊销令牌后 Runner 立即断开。
8. 电脑上开始的会话，在手机上能看到完整历史并继续。
9. 协议 schema、高风险判定、根目录约束、审批流程、离线报错、令牌吊销、跨用户隔离（用户 A 无法触达用户 B 的 Runner）都有测试；类型检查、lint、测试全部通过。

### M2：jyywiki → Notion

实现见[网页读取与 Notion 工作流](guide/web-fetch.md)。

待实机验收：在 jyywiki 页面点书签小工具，新会话读取页面，按笔记 skill 整理，经 Notion
MCP 写入并核对结果。

### M3：Runner 本地 MCP

实现见 [Runner 本地 MCP](guide/runner-mcp.md)。

待实机验收：在 Windows PowerShell 与 WSL Runner 上启动本地 stdio
MCP（含 Python 服务器），从工作台核对工具数量和失败状态，并在会话中分别批准、拒绝一次调用。

### M4：命令沙箱

实现见 [Runner 命令沙箱](guide/runner-sandbox.md)。

- 待实机验收：在 ABI
  3 或更新的 WSL 和 macOS 上验证沙箱状态、允许的写入位置、根目录外写入拒绝、取消与超时。
- 后续：研究屏蔽 systemd 用户总线、Docker 等本地服务套接字，限制沙箱外的间接写入。

### M5：macOS Runner

### M6：浏览器能力

浏览器观察与动作由 Runner 执行，基于
[agent-browser](https://github.com/vercel-labs/agent-browser)（Apache-2.0，Rust
CLI，通过 CDP 控制 Chrome）。它把页面读成无障碍树，每个可操作元素带一个引用（如
`@e1`）；Agent 对引用执行动作，再读一次页面核对结果。`v0.6.1` 的浏览器代码不再找回。

开工前用 ADR 定下：

- 接入方式：`agent-browser mcp` 是 stdio MCP 服务器，工具带
  `readOnlyHint`，可以直接走 M3 的本地 MCP 路径与审批规则；另一种是 Runner 把它包装成内置工具。倾向前者。
- 登录态页面：先验证 `--auto-connect` 接管用户正在用的 Chrome（Chrome 144 起在
  `chrome://inspect/#remote-debugging`
  开启，首次连接时浏览器弹窗确认）。满足不了再做 Chrome 扩展。
- 不可信内容：页面文字可能含提示注入，开启 `--content-boundaries`
  标出页面来源的输出。接管用户 Chrome 时不能用 `--allowed-domains` 限制域名。

### M7：桌面操作

Runner 操作本机桌面应用，基于
[agent-desktop](https://github.com/vercel-labs/agent-desktop)（Apache-2.0，Rust
CLI）。它读取操作系统的无障碍树，而不是截图：macOS 用 AX API，Windows 用 UI
Automation，Linux 用 AT-SPI。用法与 agent-browser 相同：读快照、对引用执行动作、再读一次核对。默认只走无障碍接口，不移动鼠标、不抢焦点；`--headed`
才允许真实的键鼠输入。它同样提供 `agent-desktop mcp`。

开工前用 ADR 定下：

- 权限：桌面操作不受根目录约束，现有档位管不住。需要决定哪个档位允许它、`--headed`
  是否单独审批。它的 MCP 工具没有
  `readOnlyHint`，按 M3 规则在自动执行模式下每次调用都要审批。
- 平台：macOS 13+（用户需授予「辅助功能」权限）、Windows 10 1809+、Ubuntu 24.04+。WSL
  Runner 操作不到 Windows 桌面，Windows 桌面由 PowerShell Runner 负责。
- 隐私：快照、剪贴板和截图可能含桌面上的私人内容，会发送到服务端和模型。
