---
title: 权限与审批
parent: 使用指南
nav_order: 1
---

# 权限与审批
{: .no_toc }

1. TOC
{:toc}

## 档位

档位只能在 Runner 所在的电脑上设定，是这台 Runner 的上限。首次 `connect` 时选择，之后用 `prism-runner connect --reset` 重新选。

| 档位 | 文件工具 | 命令 |
| --- | --- | --- |
| 只读 | 只读根目录内 | 拒绝 |
| 根目录内可写（`root-write`） | 根目录内读写，根目录外拒绝 | 按审批模式；有命令沙箱时受操作系统写入限制 |
| 完全访问 | 不限 | 不审批，无沙箱 |

## 审批模式

审批模式只对「根目录内可写」档位有意义，在工作台按 Runner 切换，默认逐条审批。服务端能改的只有这一项。

- **逐条审批**：每条命令都要你批准。
- **自动执行**：只有高风险命令要你批准，其余直接运行。

审批卡片显示 Runner、工作目录和命令。批准只对这一次生效，不会被记住，也不能越过 Runner 的权限范围。拒绝后 Agent 会收到拒绝结果。

## 高风险命令

Runner 自己判定哪些命令算高风险。命中时请求审批，不会直接拒绝。

- 递归删除或移动：`rm -r`、`Remove-Item -Recurse`、覆盖式 `mv`。
- 提权：`sudo`、`runas`。
- 安装或卸载系统软件包；`pip`、`pipx`、`uv tool`、`cli-hub` 的安装与卸载，详见 [CLI-Anything](cli-anything.md#approval)。
- 命令里写出根目录以外的路径。

git 操作和解析不了的命令不算高风险。

{: .warning }
高风险判定是防误操作的护栏，不是安全边界。真正限制写入范围的是下面的命令沙箱。

## 命令沙箱 {#sandbox}

Linux、WSL 和 macOS 上的 Runner 在「根目录内可写」档位下，用操作系统限制 `run_command` 及其子进程直接写文件的范围。Linux 和 WSL 用 Landlock（需要 ABI 3 或更新版本），macOS 用 Seatbelt。命令仍然可以读取和执行根目录外当前用户有权访问的文件。为什么这样选见 [ADR 0004](../reference/adr.md)。

Runner 启动时在终端报告沙箱状态，服务端也把状态和允许写入的位置提供给工作台和 Agent。内核或平台不支持时（包括 Windows），Runner 报告原因，命令照常按审批规则运行，但没有操作系统写入限制。如果沙箱在启动时可用、执行某条命令时却设置失败，这条命令返回失败。

### 允许写入的位置

- Runner 的根目录。
- 系统临时目录 `/tmp`，以及存在的绝对路径 `$TMPDIR`。macOS 用解析后的 `/private/tmp`，并允许 `/private/var/folders`。
- Runner 用户的 `~/.cache`，目录不存在时 Runner 尝试创建。
- 存在的字符设备 `/dev/null`、`/dev/zero` 和 `/dev/tty`。
- 本机配置的额外目录。

某个工具需要写其他目录时，编辑 Runner 所在环境的 `~/.prism-runner/config.json`，在现有 JSON 对象里加 `writableDirs`：

```json
{
  "writableDirs": ["/home/my-user/project-build-cache"]
}
```

用已存在的绝对目录路径，然后重启 Runner。Runner 会解析符号链接并报告实际路径。只有本机用户能改这个列表。文件工具仍按根目录约束，额外目录只给命令用。

### 沙箱管不到的地方

- 批准某条命令不会扩大沙箱范围。确实需要到处写时，在 Runner 所在机器上用 `connect --reset` 改成「完全访问」，这个档位没有沙箱。
- 沙箱限制的是命令进程发起的文件写入、截断、创建、移动和删除。Landlock 仍允许修改权限、时间戳等元数据操作。
- 命令仍能访问网络，也可能让 systemd 用户服务、Docker 等本地守护进程在允许范围外代为写入。
- Runner 从本地配置启动的 [MCP 服务器进程](runner-mcp.md)不在沙箱内。

只把 Runner 连接到你信任的 Prism 服务端。

## 本地 MCP 调用的审批

本地 MCP（包括浏览器和桌面操作）的调用按同一套档位和审批模式走，规则见[本地 MCP](runner-mcp.md#permissions)。
