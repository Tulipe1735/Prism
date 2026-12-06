---
title: 部署与连接
nav_order: 2
---

# 部署与连接
{: .no_toc }

从源码启动服务端和工作台，再把 Windows 和 WSL 的 Runner 连上来。

1. TOC
{:toc}

## 准备

- Node.js 22.18.0 或更新版本。服务端用 `node src/main.ts` 直接运行 TypeScript，Node.js 从 22.18.0 起默认支持。
- pnpm。
- 一个可用的 Postgres 数据库。服务端启动时自动建表。
- 从源码构建 Runner 时需要 Go 1.24 或更新版本。

## 启动服务端与工作台

1. 准备 Postgres 数据库。从使用 Clerk 的旧预览版切换过来时，用一个新的空数据库，用户需要重新接受邀请并连接 Runner。
2. 把[服务端配置示例](https://github.com/Tulipe1735/Prism/blob/main/apps/server/.env.example)复制到 `apps/server/.env`，设置 `DATABASE_URL` 和 `PRISM_WEB_ORIGIN`。分别运行 `openssl rand -base64 32` 生成 `PRISM_AUTH_SECRET` 和 `PRISM_SECRET_KEY`。重启时沿用这两个值，否则登录会话失效、已保存的模型密钥无法解密。
3. 把[工作台配置示例](https://github.com/Tulipe1735/Prism/blob/main/apps/web/.env.example)复制到 `apps/web/.env.local`，把 `NEXT_PUBLIC_PRISM_SERVER_URL` 设为浏览器能访问到的服务端地址。生产构建在构建时读取这个地址。
4. 要在手机上用，给工作台和服务端一个手机和电脑都能访问的 HTTPS 地址。把工作台的实际来源填进 `PRISM_WEB_ORIGIN`，例如 `https://prism.example.com`，末尾不带斜杠。服务端入口需要支持 HTTP、SSE 和 WebSocket。

在仓库根目录安装依赖，然后在两个终端分别启动服务端和工作台：

```sh
pnpm install --frozen-lockfile
pnpm --filter @prism/server exec node --env-file=.env src/main.ts
pnpm --filter @prism/web dev
```

## 邀请用户与重置密码

服务端首次启动建好表之后，在使用同一份数据库配置的终端里运行：

```sh
pnpm --filter @prism/server invite user@example.com
pnpm --filter @prism/server reset-password user@example.com
```

把生成的链接发给对应的人。

- 邀请链接 7 天有效，只能用于还没注册的邮箱。
- 密码重置链接 24 小时有效，只能给已有账号生成。重置后，该账号已有的登录会话立即失效。
- 每个链接只能用一次。

用户打开邀请链接，填写名字和密码后进入工作台；之后在登录页用邮箱和密码登录。整个流程不需要邮件服务，见 [ADR 0006](reference/adr.md)。

## 配置模型

在工作台的「设置」里填写 OpenAI 兼容的 Base URL、模型名和模型密钥。密钥加密保存，重新打开设置只会显示「已保存」。

### 通过 Magpie 接入

在 Magpie 启动网关后，打开「设置 → 使用 Magpie」。Magpie 和 Prism 服务端在同一环境时，用默认的 `http://127.0.0.1:3425/v1`。在「模型」里填 Magpie 提供的完整模型 ID，保存后发一条测试消息。[Magpie 网关文档](https://usemagpie.ai/docs/integrate)

网关和服务端分开运行时，填服务端能访问到的网关地址（以 `/v1` 结尾），并用 Magpie 发放的专用网关密钥替换预设值。浏览器或 Runner 所在机器的 `localhost` 和服务端的 `localhost` 不是同一个。[Magpie 远程接入](https://usemagpie.ai/docs/remote)

DeepSeek 的接入细节见 [DeepSeek 接入笔记](reference/deepseek.md)。

## 连接 Runner

### 从源码构建

在仓库根目录构建本机的 Runner，然后连接：

```sh
pnpm --filter @tulipe1735/prism-runner build
./apps/runner/dist/prism-runner connect --server http://localhost:8787
```

Windows PowerShell 里用 `./apps/runner/dist/prism-runner.exe`。直接运行二进制不需要 Node.js。npm 包里带着目标平台的二进制，`prism-runner` 命令通过 Node.js 22 或更新版本启动它。

### 使用发布包

启动工作台后，在 Runner 面板复制连接命令，分别在 Windows PowerShell 和 WSL bash 里运行。面板里的命令从 GitHub Release 安装 Runner：

```sh
npm exec --yes --package=https://github.com/Tulipe1735/Prism/releases/download/web-m1-preview.1/tulipe1735-prism-runner-0.1.0.tgz -- prism-runner connect --server https://server.example.com
```

{: .warning }
发布包要搭配对应版本的服务端。从当前源码启动服务端时，用同一份源码构建 Runner。M1 预览包没有命令沙箱。

### 首次连接

在各自的终端里选择根目录和档位，再到工作台确认两个设备码。保持两个终端运行。档位和审批的含义见[权限与审批](guide/permissions.md)。

用专门的测试目录试用。Runner 会在你的电脑上执行 Agent 发来的命令，只把它连到你信任的 Prism 服务端。

## 登录 Windows 后自动连接 Runner {#autostart}

先在 Windows PowerShell 和 WSL 里各手动运行一次 `prism-runner connect`，完成设备码绑定并选好根目录和档位。Windows Runner 的档位不能是只读。两个 Runner 在线后，在工作台配好模型，把下面的提示词发给 Agent：

```text
请把我的 Prism Runner 设置为登录 Windows 后在后台自动连接。

要求：
- 所有命令都用 run_command 在 Windows PowerShell Runner 上执行。不要用 WSL Runner，也不要用 write_file，因为目标文件在根目录外。
- 不要运行下面的 autostart.ps1，也不要启动新的 prism-runner 进程。同一个 Runner 再次连接会让当前进程退出，正在执行的命令会中断。
- 如果没有 WSL Runner，跳过 WSL 相关的步骤，并去掉 autostart.ps1 中的 Start-Process 一行。

步骤：
1. 用 wsl.exe -l -q 和在线 Runner 列表确认 WSL Runner 所在的发行版，下文记作 <发行版>。
2. 把正在运行的 Runner 程序复制到固定位置，因为 npx 缓存可能被清理：
   New-Item -ItemType Directory -Force "$HOME\.prism-runner\bin" | Out-Null
   Copy-Item (Get-Process prism-runner | Select-Object -First 1).Path "$HOME\.prism-runner\bin\prism-runner.exe"
   wsl.exe -d <发行版> -e sh -c 'mkdir -p ~/.prism-runner/bin && cp $(readlink /proc/$(pgrep -xo prism-runner)/exe) ~/.prism-runner/bin/prism-runner'
3. 用单引号 here-string（@' … '@）把下面三行写入 $HOME\.prism-runner\autostart.ps1，只替换 <发行版>，$HOME 等变量保持原样：
   $dir = Join-Path $HOME '.prism-runner'
   Start-Process wsl.exe -WindowStyle Hidden -ArgumentList '-d <发行版> -e sh -c "exec $HOME/.prism-runner/bin/prism-runner connect >>$HOME/.prism-runner/runner.log 2>&1"'
   & "$dir\bin\prism-runner.exe" connect *>> "$dir\runner.log"
4. 在 HKCU:\Software\Microsoft\Windows\CurrentVersion\Run 下设置字符串值 PrismRunner：
   powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "<autostart.ps1 的完整路径>"
5. 读回两个程序文件、autostart.ps1 和注册表值，确认都存在且内容正确。然后告诉我：关闭两个 Runner 终端，注销并重新登录 Windows，再在工作台确认两个 Runner 在线。
```

- 这些命令写到根目录以外，会请求审批。核对每条命令后再批准。
- 登录时会有一个 PowerShell 窗口一闪而过。日志写在 Windows 和 WSL 各自的 `~/.prism-runner/runner.log`。
- 令牌被吊销后，后台 Runner 会退出。重新运行 `prism-runner connect` 绑定，然后注销并重新登录。
- 更新 Runner 前，先停掉后台 Runner，更新后再发一次提示词。

在 PowerShell 里停止并关闭自动连接（把 `Ubuntu` 换成你的发行版）：

```powershell
Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name PrismRunner
Stop-Process -Name prism-runner
wsl.exe -d Ubuntu -e pkill -x prism-runner
```
