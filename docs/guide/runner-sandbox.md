# Runner 命令沙箱

Linux、WSL 和 macOS 的 Runner 在「根目录内可写」（`root-write`）档位下，通过操作系统限制
`run_command` 及其子进程直接写入文件的范围。Linux 和 WSL 使用 Landlock（需要 ABI
3 或更新版本），macOS 使用 Seatbelt。命令仍可读取和执行根目录外当前用户有权访问的文件。

Runner 启动时在终端报告沙箱状态，服务端也会把状态和允许写入的位置提供给工作台和 Agent。如果内核或平台不支持沙箱（包括 Windows），Runner 会报告原因，命令按原有审批规则运行，且没有操作系统写入限制。若沙箱在启动时可用，却在执行某条命令时设置失败，该命令会返回失败。

## 允许写入的位置

- Runner 的根目录。
- 系统临时目录 `/tmp`，以及存在的绝对路径 `$TMPDIR`。macOS 使用解析后的
  `/private/tmp`，并允许 `/private/var/folders`。
- Runner 用户的 `~/.cache`。目录缺失时 Runner 尝试创建。
- 存在的字符设备 `/dev/null`、`/dev/zero` 和 `/dev/tty`。
- 本机配置的额外目录。

若某个工具需要写入其他目录，编辑运行 Runner 的环境中的
`~/.prism-runner/config.json`，向现有 JSON 对象加入 `writableDirs` 字段，例如：

```json
{
  "writableDirs": ["/home/my-user/project-build-cache"]
}
```

使用已存在的绝对目录路径并重启 Runner。Runner 会解析符号链接并报告实际路径。只有本机用户可以更改这个列表。文件工具仍按根目录约束，额外目录仅供命令使用。

## 审批与适用范围

「只读」档位拒绝执行命令。「根目录内可写」档位继续按审批模式运行命令，高风险命令判定仍是防误操作的护栏。批准某条命令不会扩大沙箱范围。若确实需要在任意位置写入，用户可以在 Runner 所在机器上通过
`connect --reset` 改用「完全访问」档位，该档位的命令无沙箱。

沙箱限制由命令进程发起的文件内容写入、截断、创建、移动和删除等操作。Linux 的 Landlock 仍允许某些元数据操作，例如修改权限和时间戳。命令仍可访问网络，也可能让 systemd 用户服务、Docker 或其他本地守护进程在允许位置以外代为写入。对于这些操作，命令审批只是护栏。Runner 从本地配置启动的
[MCP 服务器进程](runner-mcp.md) 无命令沙箱。

只把 Runner 连接到你信任的 Prism 服务端。
