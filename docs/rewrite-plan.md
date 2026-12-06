# 重写计划

Prism 正在从桌面工作台重写为多用户网页服务。桌面版停在 `v0.6.1`。为什么这样做见
[ADR 0001](adr/0001-cloud-agent-loop-with-local-runners.md) 、
[ADR 0002](adr/0002-skills-live-in-the-account.md)、
[ADR 0003](adr/0003-native-go-runner-with-npm-launcher.md)、
[ADR 0004](adr/0004-root-write-command-sandbox.md)、
[ADR 0005](adr/0005-browser-through-agent-browser-mcp.md)、
[ADR 0006](adr/0006-self-hosted-auth-with-better-auth.md) 与
[ADR 0007](adr/0007-desktop-through-agent-desktop-mcp.md)，术语见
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

Agent 通过 Runner 使用 [CLI-Anything](https://github.com/HKUDS/CLI-Anything)
的 CLI（`cli-anything-<software>`）操作 GIMP、LibreOffice、Blender 等软件，作为 M7 界面操作之外的结构化路径。CLI 和上游软件由本机用户安装；Agent 用
`run_command` 调用，沿用根目录约束、命令沙箱、高风险判定和审批。用 `/cli-anything`
生成新 CLI 在编程 Agent 中完成，不在范围内。

CLI-Anything README（2026-12-06 读取）给出的事实，实现前用实际安装的版本核对，并写进 ADR
0008：

- `pip install cli-anything-hub` 提供
  `cli-hub list|search|info|install|update|uninstall|launch`。
- 每个 CLI 是 Python 包，命令名为 `cli-anything-<software>`，模块在
  `cli_anything.<software>` 下；`--json` 输出结构化结果；不带子命令时进入 REPL。
- 安装后的包内带一份 `cli_anything/<software>/skills/SKILL.md`，有 `name` 和
  `description` frontmatter。
- 多数 CLI 调用真实软件的后端，需要另外安装上游软件。

#### A. Runner 发现 CLI

- Runner 上线时扫描 PATH 中名为 `cli-anything-*` 的可执行文件（Windows 包括 `.exe` 和
  `.cmd`），之后每 60 秒重扫一次，只在结果变化时上报。**扫描不执行找到的程序**：执行它们等于绕过审批运行未审核的代码。
- 每个 CLI 上报命令名、解析后的路径，以及包内 `SKILL.md`
  的文本和 SHA-256。通过 pip 元数据定位 `SKILL.md`，例如脚本对应的 Python 环境中
  `*.dist-info` 的 `entry_points.txt` 和 `RECORD`。找不到或超过 64 KB 时只报告缺失原因。
- 协议：在 `RunnerFrame` 中新增 CLI 报告帧，在 `packages/protocol`
  中定义条目数、字段长度和总大小上限。服务端像本地 MCP 报告一样，把它保存在 Runner 连接的内存中，Runner 断开即清除。
- Agent 上下文的在线 Runner 列表中列出每台 Runner 的 CLI 名称，以及该 CLI 的 skill 是否已导入账号。
- 工作台 Runner 面板在每台在线 Runner 下列出 CLI 及 skill 状态，手机布局可用。没有 CLI 时不显示这一栏。

#### B. 从 Runner 导入 skill

- Runner 面板中，每个带 `SKILL.md`
  的 CLI 旁有「导入 skill」。导入时服务端取这台 Runner 最新报告中的文本，存成账号 skill，与上传或 GitHub 安装的 skill 一样出现在 Skills 面板。
- `SkillSource`
  新增 Runner 来源：记录 Runner、CLI 名称和内容哈希。「更新」时从这台 Runner 的最新报告重新读取，哈希不同才替换。Runner 离线或不再报告这个 CLI 时，导入和更新返回明确错误。
- skill 只含 `SKILL.md`，不带支持文件，沿用现有的 frontmatter 校验和大小上限。
- 只能从自己的 Runner 导入。这是 skill 的第三种来源，在 ADR 0008 中说明它和
  [ADR 0002](adr/0002-skills-live-in-the-account.md)
  的关系：skill 仍由用户在工作台安装、保存在账号中。

#### C. 安装算高风险

在 `apps/runner/native/risk.go` 中加入规则，命中时请求审批，原因写明是安装或卸载：

- `pip`、`pip3`、`python -m pip`（含 `python3` 和 Windows 的 `py`）和 `uv pip` 的
  `install`、`uninstall`。命令本身是根目录内的路径时（例如
  `.venv/bin/pip`、`.venv\Scripts\pip.exe`）不计入：这是项目虚拟环境，写入受根目录和沙箱约束。
- `pipx` 和 `uv tool` 的 `install`、`uninstall`、`upgrade`、`reinstall`。
- `cli-hub` 的 `install`、`update`、`uninstall`。

#### 交付物

- 代码：协议、Runner、服务端和工作台一起改；协议改动后用 `pnpm runner:schema`
  更新 Runner 嵌入的 JSON Schema。
- ADR
  0008：为什么由 Runner 扫描 PATH 而不执行 CLI、为什么 skill 取自包内副本而不是 GitHub、扫描间隔和上限，以及被否决的方案（至少包括：把 CLI 包装成 MCP 服务器；Runner 内置
  `cli-hub` 工具；由服务端安装 CLI）。
- `docs/guide/runner-cli-anything.md`：安装、Runner 面板、导入 skill、审批、`writableDirs`
  和限制。在两份 README 的安全说明中注明：Runner 会把发现的 CLI 及其 `SKILL.md`
  文本发给服务端；CLI 启动的上游软件只受命令沙箱和审批约束。
- 实现后，本节和 M2–M7 一样，改为“实现见……”并列出待实机验收的条目。

#### 测试

按 [AGENTS.md](../AGENTS.md) 的 Testing 要求，至少覆盖：

- Runner：扫描只认 `cli-anything-*`
  和 Windows 的扩展名；不执行找到的程序（用一个运行时会写标记文件的假 CLI 验证）；`SKILL.md`
  缺失和超限；结果不变时不重复上报；C 中每条规则命中和不命中的例子，包括根目录内的虚拟环境。
- 协议：CLI 报告帧的上限和非法字段。
- 服务端：报告只对所属用户可见；断开后清除；用户 A 不能从用户 B 的 Runner 导入；离线 Runner 和缺失 CLI 返回明确错误；导入记录来源和哈希；更新只在哈希变化时替换；Agent 上下文包含 CLI 列表。
- 端到端（真实 Runner）：放一个假的 `cli-anything-demo` 和包内
  `SKILL.md`，Runner 面板显示它，导入后 Agent 能加载这份 skill；自动执行模式下
  `pip install` 请求审批。
- 工作台：CLI 列表、导入按钮和错误状态的渲染。

#### 实机验收（初稿）

- 在 WSL Runner（`root-write`，沙箱可用）和 Windows PowerShell Runner 上安装 `cli-hub`
  和一个 CLI（例如 LibreOffice）。60 秒内工作台 Runner 面板显示该 CLI 和「导入 skill」。
- 导入 skill 后，Agent 按 skill 用该 CLI 在根目录内生成文件并导出，核对产物。逐条审批模式下每条命令都弹出审批，拒绝一次后 Agent 收到拒绝；在 WSL 中写到根目录以外时被沙箱拒绝。记录 CLI 和上游软件需要加入的
  `writableDirs`。
- 自动执行模式下，`cli-hub install` 和 `pip install` 请求审批，根目录内 `.venv` 中的
  `pip install` 直接运行。
- 卸载 CLI 后，60 秒内从 Runner 面板消失；已导入的 skill 保留在账号中，点「更新」时报告该 CLI 已不存在。
