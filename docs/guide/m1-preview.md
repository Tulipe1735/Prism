# M1 实机验收

使用
[Web M1 预览版](https://github.com/Tulipe1735/Prism/releases/tag/web-m1-preview.1)、Node.js
22.18.0 或更新版本、pnpm 和可用的 Postgres 数据库。服务端启动时创建所需的表。服务端用
`node src/main.ts` 直接运行 TypeScript，Node.js 从 22.18.0 起默认支持这种运行方式。

## 启动服务端与工作台

1. 准备 Postgres 数据库。从使用 Clerk 的预览版切换时，请配置一个新的空数据库。用户需重新接受邀请并连接 Runner。
2. 把 [服务端配置示例](../../apps/server/.env.example) 复制到 `apps/server/.env`。设置
   `DATABASE_URL` 和 `PRISM_WEB_ORIGIN`。分别运行 `openssl rand -base64 32` 生成
   `PRISM_AUTH_SECRET` 和
   `PRISM_SECRET_KEY`。重启时沿用这两个值，以便验证登录会话和解密已保存的模型密钥。
3. 把 [工作台配置示例](../../apps/web/.env.example) 复制到 `apps/web/.env.local`，把
   `NEXT_PUBLIC_PRISM_SERVER_URL`
   设置为浏览器可访问的服务端地址。生产构建在构建时读取此地址。
4. 用手机验收时，使用手机和电脑都能访问的 HTTPS 地址。将工作台的实际来源填入
   `PRISM_WEB_ORIGIN`（例如
   `https://prism.example.com`，末尾无斜杠）。服务端入口需要支持 HTTP、SSE 和 WebSocket。

在仓库根目录运行
`pnpm install --frozen-lockfile`，然后在两个终端分别启动服务端和工作台。

```sh
pnpm --filter @prism/server exec node --env-file=.env src/main.ts
pnpm --filter @prism/web dev
```

## 创建邀请和密码重置链接

服务端首次启动并创建表后，在使用同一数据库配置的终端执行以下命令。把生成的链接发给对应用户。

```sh
pnpm --filter @prism/server invite user@example.com
pnpm --filter @prism/server reset-password user@example.com
```

邀请有效期为 7 天，只能用于尚未注册的邮箱。密码重置链接有效期为 24 小时，只能为已有账号创建。每个链接只能使用一次。用户打开邀请链接，填写名字和密码后进入工作台；之后在登录页用邮箱和密码登录。重置密码后，该账号已有的登录会话立即失效。

## 安装并连接验收用 Runner

安装 Go 1.24 或更新版本后，在仓库根目录构建本机的 Go Runner。

```sh
pnpm --filter @tulipe1735/prism-runner build
./apps/runner/dist/prism-runner connect --server http://localhost:8787
```

Windows PowerShell 中使用
`./apps/runner/dist/prism-runner.exe`。直接运行二进制无需 Node.js。npm 安装包包含构建目标平台的二进制，`prism-runner`
命令通过 Node.js 22 或更新版本启动它。

### 使用已发布的 M1 预览包

启动工作台后，在 Runner 面板复制连接命令，分别在 Windows PowerShell 和 WSL
bash 中运行。预览版从 GitHub
Release 安装 Runner。发布包搭配对应版本的服务端使用。从当前源码启动服务端时，使用同一源码构建 Runner。手动运行时，把示例域名换成实际服务端地址。

```sh
npm exec --yes --package=https://github.com/Tulipe1735/Prism/releases/download/web-m1-preview.1/tulipe1735-prism-runner-0.1.0.tgz -- prism-runner connect --server https://server.example.com
```

在各自的终端选择根目录和档位，再在工作台确认两个设备码。保持两个终端运行。Runner 在本机执行命令。当前源码构建的 Runner 在支持沙箱的 WSL 上限制「根目录内可写」档位的命令写入，读取仍可访问根目录外。Windows 和旧 M1 预览包没有命令沙箱。审批和高风险判定是防误操作的护栏。使用专门的测试目录和测试文件。详见
[Runner 命令沙箱](runner-sandbox.md)。

## 核对远程执行闭环

1. 在电脑 Chrome 和手机 Safari 登录同一受邀账号。在工作台设置 OpenAI 兼容的 Base
   URL、模型密钥和模型名，重新打开设置，确认已保存状态。
2. 确认工作台显示两台在线 Runner，分别为 Windows PowerShell 和 WSL bash。
3. 在电脑上打开会话，请 Agent 查看 WSL 测试仓库最近的提交。确认审批卡显示 WSL
   Runner、工作目录和命令。批准后观察输出，另发起一次调用并拒绝，确认会话记录拒绝结果。
4. 将测试 Runner 切换到自动执行。确认普通目录列表命令直接运行，递归删除测试目录的命令仍请求审批。拒绝后确认目录仍在。
5. 在根目录内读、写和编辑测试文件，尝试写入根目录以外的测试路径并确认 Runner 拒绝。用测试命令检查取消、超时和子进程退出。断开 Runner 后确认调用报告离线，重新连接后吊销令牌并确认 CLI 退出。
6. 在手机上打开电脑发起的会话，核对历史、审批结果和工具输出，再发送一条消息继续会话。

完整的验收条件见 [M1 验收标准](../rewrite-plan.md#m1远程执行闭环)。

## 通过 Magpie 接入模型

在 Magpie 启动网关后，打开工作台的「设置 → 使用 Magpie」。如果 Magpie 与 Prism 服务端运行在同一环境，可用默认的
`http://127.0.0.1:3425/v1`。在「模型」填入 Magpie 提供的完整模型 ID，然后保存并发送一条测试消息。[Magpie 网关文档](https://usemagpie.ai/docs/integrate)

如果网关与 Prism 服务端分开运行，填写服务端可访问的网关地址（以 `/v1`
结尾），并用 Magpie 发放的专用网关密钥替换预设值。浏览器或 Runner 所在机器的 `localhost`
与服务端的 `localhost` 分开。[Magpie 远程接入](https://usemagpie.ai/docs/remote)

## 会话压缩与指令文件

- 当待发送的会话上下文达到约 12 万字符，服务端用当前模型总结较早的条目，保留近期约 3.2 万字符及完整的工具调用与结果。工作台显示压缩记录，旧消息和工具输出仍可查阅。
- Agent 首次调用根目录或其子目录里的工具时，Runner 按根目录到调用目录的顺序检查
  `AGENTS.md`。如果发现当前上下文没有包含的指令，Runner 先把文件交给 Agent。Agent 阅读后重新决定是否调用工具，命令仍按所选审批模式执行。
- 每份指令文件最多读取 16
  KiB。Runner 以解析后的目录路径为准，跳过指向根目录外的指令文件。目录内的指令仅适用于该 Runner 上相应的目录树。
