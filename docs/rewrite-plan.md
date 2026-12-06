# 重写计划

Prism 正在从桌面工作台重写为多用户网页服务。桌面版停在 `v0.6.1`。为什么这样做见
[ADR 0001](adr/0001-cloud-agent-loop-with-local-runners.md) 、
[ADR 0002](adr/0002-skills-live-in-the-account.md)、
[ADR 0003](adr/0003-native-go-runner-with-npm-launcher.md)、
[ADR 0004](adr/0004-root-write-command-sandbox.md)、
[ADR 0005](adr/0005-browser-through-agent-browser-mcp.md)、
[ADR 0006](adr/0006-self-hosted-auth-with-better-auth.md)、
[ADR 0007](adr/0007-desktop-through-agent-desktop-mcp.md) 与
[ADR 0008](adr/0008-cli-anything-through-run-command.md)，术语见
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
- 登录使用服务端自托管的 Better
  Auth：邮箱和密码登录，只能凭服务端命令行生成的邀请链接注册。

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

1. 受邀用户在手机 Safari 与电脑 Chrome 上凭邀请链接注册，并用邮箱和密码登录。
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

实现见 [在 Runner 上使用浏览器](guide/runner-browser.md)。

待实机验收：在 PowerShell Runner 上接管已登录的 Chrome，读取一个需要登录的页面。

### M7：桌面操作

实现见 [在 Runner 上操作桌面](guide/runner-desktop.md)。

待实机验收：

- 在 PowerShell Runner 上按指南配置 agent-desktop，工作台显示 `desktop`
  和 31 个工具；不写 `tools` 时显示连接失败。会话中让 Agent 用 `desktop_launch`
  打开记事本、写入一行文字并读快照核对；根目录内可写档位下每次调用都弹出审批，拒绝一次后 Agent 收到拒绝。
- 停止 Runner 后，`desktop_launch` 打开的记事本仍在运行。
- 在 macOS 13+ 和 Ubuntu 24.04+ 上核对授权提示与快照。macOS 的验收待 M5 的 macOS
  Runner 完成后进行。

### M8：接入 CLI-Anything

实现见 [在 Runner 上使用 CLI-Anything](guide/runner-cli-anything.md)。

待实机验收：

- 在沙箱可用的 WSL Runner 和 Windows PowerShell Runner 上按指南安装 LibreOffice
  CLI 和 LibreOffice 本体。在工作台确认两台 Runner 都显示命令名和 **导入 skill**
  按钮。从其中一台导入，在 **Skills** 核对记录。
- 让 Agent 在两台 Runner 的根目录分别用该 skill 生成 Writer 文档并导出 PDF，核对产物。逐条审批模式下每条命令都请求审批，拒绝一次并核对 Agent 收到拒绝。批准一次向 WSL 根目录以外且不在沙箱允许范围内的测试路径写入的命令，核对沙箱拒绝写入。记录运行 CLI 或上游软件所需的额外
  `writableDirs`。
- 自动执行模式下在 Runner 的根目录测试 `cli-hub install`、`pip install` 和通过根目录内
  `.venv` 的 pip 路径安装。前两项应请求审批，第三项应直接运行。
- 卸载 CLI。等待一轮 Runner 扫描和工作台刷新，核对 CLI 已从 Runner 面板消失。账号中仍可使用已导入的 skill，点击
  **更新** 时会显示 CLI 已不存在。
