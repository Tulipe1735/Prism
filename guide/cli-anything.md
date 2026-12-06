---
title: CLI-Anything
parent: 使用指南
nav_order: 7
---

# 在 Runner 上使用 CLI-Anything
{: .no_toc }

用 [CLI-Anything](https://github.com/HKUDS/CLI-Anything) 操作 Runner 所在环境里的 LibreOffice、GIMP 或 Blender 等软件。Agent 通过 `run_command` 执行 `cli-anything-<software>`，加 `--json` 拿到结构化结果。为什么不另做工具见 [ADR 0008](../reference/adr.md)。

生成新 CLI 的 `/cli-anything` 命令要在编程 Agent 里用，不在 Prism 里。

1. TOC
{:toc}

## 安装 CLI 并连接 Runner

在 Runner 所在环境安装 CLI-Hub 和要用的 CLI。[CLI-Hub 0.4.1](https://pypi.org/project/cli-anything-hub/0.4.1/) 需要 Python 3.10 或更新版本。下面以 LibreOffice CLI 为例；转换 PDF 等需要上游软件的格式时，还要装 LibreOffice 本体。`cli-hub info libreoffice` 可以查看依赖。

WSL 或其他 bash 环境（Ubuntu 缺 venv 模块或 pip 时先装 `python3-venv`）：

```bash
venv="$HOME/.venvs/prism-cli-anything"
python3 -m venv "$venv"
export PATH="$venv/bin:$PATH"
python -m pip install cli-anything-hub
cli-hub install libreoffice
command -v cli-anything-libreoffice
```

Windows PowerShell：

```powershell
$venv = Join-Path $HOME '.venvs\prism-cli-anything'
python -m venv $venv
$env:Path = "$(Join-Path $venv 'Scripts');$env:Path"
$env:PYTHONUTF8 = '1'
python -m pip install cli-anything-hub
cli-hub install libreoffice
Get-Command cli-anything-libreoffice
```

在同一个终端用 `prism-runner connect --server <服务端地址>` 连接，让 Runner 继承这里的 `PATH`。

- Windows Runner 和 WSL Runner 各看各的 `PATH`，要在每个需要的环境里分别安装。
- 已经在运行的 Runner 要重启才能拿到改过的 `PATH`。
- 在原有 `PATH` 目录里安装或卸载 CLI 时，Runner 每 60 秒扫描一次，工作台在下次刷新 Runner 列表时显示变化。

## 导入并使用 Skill

1. 打开工作台的 **Runner** 面板，在在线 Runner 下找到 **CLI-Anything** 和命令名。列表会显示有没有可导入的 Skill。
2. 点 **导入 skill**，再到 **设置 → Skills** 核对安装记录。Prism 导入包内的 `SKILL.md`，文件要有 `name` 和 `description` frontmatter，最大 64 KiB。导入的 Skill 只包含这一份文本。
3. 在会话里指定 Runner 和 Skill，例如：

   > 加载 `cli-anything-libreoffice` skill，在 WSL Runner 的根目录新建一份 Writer 文档，导出到 `demo.odt`，再核对文件。

命令要带子命令；CLI 没有子命令时会进入交互式 REPL。

同一个账号只装一份同名 Skill。只要目标 Runner 上装了对应 CLI，就能在会话里指定那台 Runner 用这个 Skill。

CLI 升级后，等导入来源的 Runner 上报，再到 **Skills** 点 **更新**。那台 Runner 离线、CLI 已卸载或包内 `SKILL.md` 不可用时，更新会显示原因，账号里保留上一次导入的 Skill。

## 审批与可写目录 {#approval}

- 「只读」拒绝命令。「根目录内可写」的「逐条审批」每条都审批。「完全访问」直接运行。
- 「根目录内可写」切到「自动执行」后，下面的安装或卸载命令仍会请求审批：
  - `pip`、`pip3`、`python -m pip`、`python3 -m pip`、`py -m pip` 和 `uv pip` 的 `install`、`uninstall`。通过根目录内的命令路径运行时不触发，例如 `.venv/bin/pip install` 或 `.\.venv\Scripts\pip.exe install`。
  - `pipx` 和 `uv tool` 的 `install`、`uninstall`、`upgrade`、`reinstall`。
  - `cli-hub` 的 `install`、`update`、`uninstall` 和 `matrix install`。
- 在启用命令沙箱的 Runner 上，把项目和导出路径放在根目录内。CLI 和它启动的上游软件在同一个命令沙箱里。软件还需要写额外的配置或缓存目录时，先建好目录，再把绝对路径加进本机 `~/.prism-runner/config.json` 的 `writableDirs`，然后重启 Runner。批准命令不会改变允许写入的位置。Windows 暂无命令沙箱。见[命令沙箱](permissions.md#sandbox)。

## 排查

**Runner 面板里没有 CLI。** 检查启动 Runner 的终端能否用 `command -v` 或 `Get-Command` 找到它。Runner 扫描名为 `cli-anything-*` 的可执行文件，Windows 接受 `.exe` 和 `.cmd`。同名命令取 `PATH` 里第一个匹配的。

**CLI 显示 Skill 不可用。** 检查当前 Python 安装里的包元数据有没有记录包内 `SKILL.md`，例如用 `python -m pip show -f cli-anything-libreoffice` 查看已安装文件。安装方式没留下匹配的 pip 元数据时，面板仍能列出 CLI。Runner 最多报告 32 个 CLI，Skill 文本也受整份报告的大小上限约束。

**命令报告缺少后端。** 在那台 Runner 所在环境安装 CLI 要求的上游软件，再检查它的命令能不能用。LibreOffice CLI 能自己生成 ODT，导出 PDF 需要 LibreOffice 本体。

## 数据流向

Runner 会把发现的 CLI、路径和包内 `SKILL.md` 文本发给服务端。发现过程只读文件。CLI 启动的上游进程沿用 `run_command` 的审批和命令沙箱。
