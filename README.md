# Prism

[English](README.en.md) | 简体中文

**Prism 正在重写为多用户网页 Agent 服务。**

在手机或电脑浏览器打开 Prism，Agent 在服务端运行，并通过你在自己电脑上连接的 Runner，在 Windows
PowerShell 或 WSL bash 中执行命令与文件操作；能力来自内置工具、MCP 与 skills。

网页重写已提供
[M1 预览版](https://github.com/Tulipe1735/Prism/releases/tag/web-m1-preview.1)。目标与里程碑见[重写计划](docs/rewrite-plan.md)，决定见
[ADR](docs/adr/)，术语见 [GLOSSARY.md](GLOSSARY.md)。

从源码启动工作台并连接 Windows、WSL Runner，见 [M1 实机验收](docs/guide/m1-preview.md)。

需要旧版 Windows 桌面工作台，请使用
[v0.6.1](https://github.com/Tulipe1735/Prism/releases/tag/v0.6.1)；它不再更新。

## 登录 Windows 后自动连接 Runner

先在 Windows PowerShell 和 WSL 中各手动运行一次
`prism-runner connect`，完成设备码绑定并选定根目录和档位。Windows
Runner 的档位不能是只读。两个 Runner 在线后，在工作台配置好模型，把下面的提示词发给 Agent：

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

- 这些命令写入根目录以外，会请求审批。核对每条命令后再批准。
- 登录时会有一个 PowerShell 窗口一闪而过。日志写在 Windows 和 WSL 各自的
  `~/.prism-runner/runner.log`。
- 令牌被吊销后，后台 Runner 会退出。重新运行 `prism-runner connect`
  绑定，然后注销并重新登录。
- 更新 Runner 版本前，先停止后台 Runner，更新后再发送一次提示词。

在 PowerShell 中停止并关闭自动连接（把 `Ubuntu` 换成你的发行版）：

```powershell
Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name PrismRunner
Stop-Process -Name prism-runner
wsl.exe -d Ubuntu -e pkill -x prism-runner
```

## 安全说明

Runner 会在你的电脑上执行 Agent 发来的命令。在支持沙箱的 Linux、WSL 和 macOS 上，「根目录内可写」档位限制命令直接写入根目录及允许的位置，读取仍可访问根目录外。命令可能通过本地服务在沙箱外写入。Windows 和其他沙箱不可用的环境仍无操作系统写入约束。高风险命令判定只是防误操作的护栏。只把 Runner 连接到你信任的 Prism 服务端。详见
[Runner 命令沙箱](docs/guide/runner-sandbox.md)。

配置为本地 MCP 的浏览器不在沙箱内，接管已登录的 Chrome 后可操作所有已登录网站，见[在 Runner 上使用浏览器](docs/guide/runner-browser.md)。配置为本地 MCP 的桌面操作也不在沙箱内，能启动任意程序并读取桌面上的窗口内容，见[在 Runner 上操作桌面应用](docs/guide/runner-desktop.md)。

Runner 会把发现的 CLI-Anything 命令、路径及包内 `SKILL.md`
文本发给服务端。CLI 及其启动的上游软件沿用 `run_command`
的审批和命令沙箱。[在 Runner 上使用 CLI-Anything](docs/guide/runner-cli-anything.md)

## 许可

MIT License。
