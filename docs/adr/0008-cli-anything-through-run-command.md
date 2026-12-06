# CLI-Anything 经 Runner 的 run_command 使用

由本机用户安装 CLI-Anything 的命令行和所需的上游软件。Runner 只从自己的 `PATH`
发现命令。Agent 通过现有的 `run_command`
调用 CLI，沿用 Runner 的权限范围、命令沙箱和审批。

## 安装核对

2026-12-06，在 WSL 的独立 Python 3.11 虚拟环境中用 pip 安装 `cli-anything-hub`
0.4.1。实际 `cli-hub --help` 包含
`list`、`search`、`info`、`install`、`update`、`uninstall` 和 `launch`，还有
`can`、`matrix` 和 `previews`。`cli-hub list --json`
也列出第三方公开 CLI，例如 npm 安装的
`lark-cli`。Prism 按本机命令名扫描，CLI-Hub 的目录可以覆盖更多种类的工具。[CLI-Hub 0.4.1](https://pypi.org/project/cli-anything-hub/0.4.1/)

`cli-hub matrix install` 可以批量安装 CLI。它与顶层 `install`、`update` 和 `uninstall`
一样，在「根目录内可写」的「自动执行」模式下请求审批。

用 `cli-hub install` 安装 GIMP 1.0.0、LibreOffice 1.0.1 和 Blender
1.0.0 的 CLI。三个命令都叫 `cli-anything-<software>`，`entry_points.txt` 均通过
`console_scripts` 指向 `cli_anything.<software>` 下的模块。各发行包的 `RECORD`
都列出对应的命令和
`cli_anything/<software>/skills/SKILL.md`。包内文件分别为 6,548、5,587 和 8,204 字节，均有
`name` 和 `description` frontmatter。`cli-hub info libreoffice`
展示的 skill 路径为目录中的
`skills/cli-anything-libreoffice/SKILL.md`。实际安装路径以包元数据为准。

三个 CLI 的帮助都列出 `--json` 和无子命令时的 REPL。实测 LibreOffice
CLI 的 REPL 可以通过 `exit` 退出，其横幅显示 1.0.0，包版本为 1.0.1。单次调用用
`--json document new` 创建了项目。经 CLI-Hub 转发带选项的命令时，
`cli-hub launch libreoffice -- --json …` 用 `--` 分隔 CLI 参数。Prism 直接执行
`cli-anything-libreoffice`。[CLI-Anything](https://github.com/HKUDS/CLI-Anything)

上游软件依赖由具体操作决定。LibreOffice CLI 用 `export render --preset odt`
导出了可识别的 OpenDocument
Text 文件。相同项目导出 PDF 时，缺少 LibreOffice 的环境返回 JSON 错误。GIMP
CLI 在只有 Pillow 的环境中导出了 16×16 PNG。Blender CLI 的 `render execute`
写入 Python 脚本并返回 Blender 命令，运行 Blender 才会渲染图像。

在 Windows PowerShell 5.1 中用 Python 3.13 安装相同版本的 LibreOffice CLI。pip 生成
`Scripts\cli-anything-libreoffice.exe`，其中嵌有本机 Python 路径，包内 `RECORD`
同时列出启动器和
`SKILL.md`。Windows 的文本是 5,818 字节的 CRLF 版本，因此内容哈希按实际文件字节计算。在重定向输出的 CP936 环境中，CLI-Hub 安装完毕后打印成功标记时出现编码错误。安装前设置
`PYTHONUTF8=1` 可避免此问题。

## 发现与导入

Runner 连接时扫描
`PATH`，之后每 60 秒重新扫描，快照变化时才上报。运行发现的程序会在审批前执行本机代码，所以扫描只读取文件和安装元数据。Runner 按
`entry_points.txt` 的 `console_scripts` 和 `RECORD` 将命令与发行包关联，再定位包内的
`SKILL.md`。包内文件对应本机安装的版本，避免从 GitHub 获取其他版本的参数和用法。找不到、读不到或超过上限时，报告保留命令和缺失原因。

报告最多包含 32 条。命令名最多 128 个 ASCII 字符，路径最多 4,096 字节，单份 `SKILL.md`
最多 65,536 字节，文本使用 UTF-8。命令名、路径、skill 文本、哈希和缺失原因共用 262,144 字节预算。上限限制了单份输入的大小和服务端为每个连接保留的数据量。服务端只在所属 Runner 在线时保留报告。工作台和 Agent 的 Runner 列表只展示 CLI 信息与 skill 状态。

用户在工作台从自己的 Runner 导入 skill。服务端读取这台 Runner 最新报告中的文本，沿用现有的 frontmatter 校验，然后把
`SKILL.md`
单独存入账号。来源记录 Runner、CLI 名称和 SHA-256。用户点击更新时，服务端从同一台 Runner 读取同一 CLI 最新报告中的文字，哈希变化后才替换。离线或卸载会使来源暂时或永久不可读，账号中已导入的副本仍可使用。

GitHub、npm 和 Runner 是账号 skill 的三个来源。Runner 报告只提供候选项，用户点击导入才安装。skill 仍保存在账号中，已导入的副本可在各设备共享，沿用 ADR
0002 的存储位置和加载方式。[ADR 0002](0002-skills-live-in-the-account.md)

用真实 WSL Runner 和 Windows PowerShell Runner 连接服务端，分别导入已安装的 LibreOffice
skill，通过 Agent 加载并导出 ODT。WSL 上卸载 CLI 后，下一轮扫描移除了报告中的命令，skill 仍保存在账号中。带 LibreOffice 本体的 PDF 导出及 ABI
3 或更新的 WSL 写入沙箱留待实机验收。

## 其他方案

- 把 CLI 包装成本地 MCP 服务器。每个 CLI 的参数、结构化输出和工具描述需要随版本同步。命令沙箱适用于
  `run_command`，本地 MCP 有自己的审批路径。
- 在 Runner 内置 `cli-hub`
  工具。安装器会管理可执行代码和依赖，沿用 shell 命令的风险判定和审批即可。
- 由服务端安装 CLI。安装会落在服务端的 Python 环境，而上游软件及文档位于用户的 Runner 环境。
