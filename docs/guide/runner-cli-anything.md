# 在 Runner 上使用 CLI-Anything

用 CLI-Anything 操作 Runner 所在环境中的 LibreOffice、GIMP 或 Blender 等软件。Agent 通过
`run_command` 执行 `cli-anything-<software>`，可用 `--json`
获取结构化结果。生成新 CLI 的 `/cli-anything`
命令在编程 Agent 中使用。[CLI-Anything](https://github.com/HKUDS/CLI-Anything)

## 安装 CLI 并连接 Runner

在运行 Runner 的环境中安装 CLI-Hub 和要使用的 CLI。CLI-Hub 0.4.1 需要 Python
3.10 或更高版本。下面以 LibreOffice
CLI 为例。安装 LibreOffice 本体后才能用这个 CLI 转换 PDF 等需要上游软件的格式。`cli-hub info libreoffice`
可查看依赖。[CLI-Hub 0.4.1](https://pypi.org/project/cli-anything-hub/0.4.1/)

在 WSL 或其他 bash 环境中运行下面的命令。Ubuntu 缺少 venv 模块或 pip 时，先安装
`python3-venv`。

```bash
venv="$HOME/.venvs/prism-cli-anything"
python3 -m venv "$venv"
export PATH="$venv/bin:$PATH"
python -m pip install cli-anything-hub
cli-hub install libreoffice
command -v cli-anything-libreoffice
```

在 Windows PowerShell 中执行下面的命令。

```powershell
$venv = Join-Path $HOME '.venvs\prism-cli-anything'
python -m venv $venv
$env:Path = "$(Join-Path $venv 'Scripts');$env:Path"
$env:PYTHONUTF8 = '1'
python -m pip install cli-anything-hub
cli-hub install libreoffice
Get-Command cli-anything-libreoffice
```

在同一个终端用 `prism-runner connect --server <服务端地址>` 连接，让 Runner 继承这里的
`PATH`。Windows Runner 和 WSL Runner 各看自己的
`PATH`，在需要使用 CLI 的环境中分别安装。已运行的 Runner 需要重启才能继承改过的
`PATH`。在原有 `PATH`
目录内安装或卸载 CLI 时，Runner 每 60 秒扫描一次，工作台在下一次刷新 Runner 列表时显示变化。

## 导入并使用 skill

1. 打开工作台的 **Runner** 面板。在在线 Runner 下找到 **CLI-Anything**
   和命令名。列表会显示是否有可导入的 skill。
2. 点击 **导入 skill**。去 **设置** 中的 **Skills** 核对安装记录。Prism 导入包内的
   `SKILL.md`，文件须包含 `name` 和 `description` frontmatter，且最多 64
   KiB。导入的 skill 只包含这一份文本。
3. 在会话中指定 Runner 和 skill。可以把下面的任务发给 Agent。

   > 加载 `cli-anything-libreoffice` skill，在 WSL
   > Runner 的根目录新建一份 Writer 文档，导出到 `demo.odt`，再核对文件。

   命令需带子命令，CLI 无子命令时会进入交互式 REPL。

同一个账号只安装一份同名 skill。只要目标 Runner 上装有对应 CLI，就可以在会话中指定该 Runner 使用已导入的 skill。

CLI 升级后，等导入来源的 Runner 上报，再到 **Skills** 点
**更新**。该 Runner 离线、CLI 已卸载或包内的 `SKILL.md`
已不可用时，更新会显示原因，账号中仍保留上一次导入的 skill。

## 审批与可写目录

- 「只读」档位拒绝命令。「根目录内可写」档位的「逐条审批」模式会审批每条命令。「完全访问」档位可直接运行命令。
- 「根目录内可写」档位切换到「自动执行」后，下列安装或卸载命令仍会请求审批。
  - `pip`、`pip3`、`python -m pip`、`python3 -m pip`、`py -m pip` 和 `uv pip` 的
    `install`、`uninstall`。通过根目录内的命令路径运行时，例如 `.venv/bin/pip install`
    或 `.\.venv\Scripts\pip.exe install`，这条高风险规则不触发。
  - `pipx` 和 `uv tool` 的 `install`、`uninstall`、`upgrade` 和 `reinstall`。
  - `cli-hub` 的 `install`、`update`、`uninstall` 和 `matrix install`。
- 在启用命令沙箱的 Runner 上，把项目和导出路径放在根目录内。CLI 及其启动的上游软件使用同一命令沙箱。如果软件还需直接写入额外的配置目录或缓存目录，先创建目录，然后把绝对路径加到本机的
  `~/.prism-runner/config.json` 的
  `writableDirs`，然后重启 Runner。批准命令不会改变允许写入的位置。Windows 暂无命令沙箱。[Runner 命令沙箱](runner-sandbox.md)

## 排查缺失的 CLI 或 skill

- **Runner 面板没有 CLI。** 检查启动 Runner 的终端能否用 `command -v` 或 `Get-Command`
  找到它。Runner 扫描名为 `cli-anything-*` 的可执行文件，Windows 接受 `.exe` 和
  `.cmd`。同名命令采用 `PATH` 中首先匹配的一项。
- **CLI 显示 skill 不可用。** 检查当前 Python 安装里的包元数据是否记录包内
  `SKILL.md`，例如用 `python -m pip show -f cli-anything-libreoffice`
  查看已安装文件。安装方式没有留下匹配的 pip 元数据时，面板仍可列出 CLI。Runner 最多报告 32 个 CLI，skill 文本也受整份报告的大小上限约束。
- **命令报告缺少后端。**
  在该 Runner 所在的环境中安装 CLI 要求的上游软件，再检查其命令是否可用。LibreOffice
  CLI 可以自行生成 ODT，导出 PDF 需要 LibreOffice 本体。

Runner 会把发现的 CLI、路径和包内 `SKILL.md`
文本发给服务端。发现过程只读取文件。CLI 启动的上游进程沿用 `run_command`
的审批和命令沙箱。[ADR 0008](../adr/0008-cli-anything-through-run-command.md)
