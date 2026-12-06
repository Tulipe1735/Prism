# 根目录内可写的命令使用 Landlock 和 Seatbelt

Runner 在 Linux 和 WSL 上重新执行自身，由内部入口安装 Landlock 规则后通过 `exec`
启动 shell。在 macOS 上通过 `sandbox-exec`
启动 shell。操作系统限制命令和子进程直接写入的路径，读取与执行仍沿用本机权限。沙箱只用于
`root-write` 的 `run_command`。用户批准命令后仍执行相同策略。

在 Linux 6.12（Landlock ABI
6）上，原型验证了根目录内写入、Git 初始化和提交、根目录外读取与网络均可用。直接写入或递归删除允许目录以外的文件、经根目录内的符号链接写出、以及 Python 子进程写出均被拒绝。重新执行自身为命令启动增加了约 2 毫秒，并保留进程组和现有的流式输出、取消与超时机制。

bubblewrap 原型也能做到文件写入约束，但要求用户安装额外的可执行文件并允许用户命名空间。Landlock 由内核提供，WSL2 内核的 5.15、6.6 和当时的开发分支配置均启用了该 LSM。内核启用还需检查 ABI：ABI
1 不支持按目录放行跨目录重命名，ABI 3 才能控制文件截断。Runner 使用严格的 ABI
3 文件规则，并在启动时测试内核是否接受规则。[Linux 内核的 Landlock 文档](https://cdn.kernel.org/doc/html/latest/userspace-api/landlock.html)

## 后果

- Linux 和 WSL 必须实际支持 ABI 3。比如配置了 Landlock 的 5.15 内核仍可能只提供 ABI
  1。Windows 暂无命令沙箱。能力不可用时 Runner 明确报告原因，命令继续按现有审批规则运行。
- 原型中，Landlock 与 bubblewrap 均无法阻止 `systemd-run --user`
  通过 systemd 用户总线在沙箱外启动进程。seccomp 也无法阻止守护进程代为写入，因此本阶段不采用 seccomp。Docker 套接字和其他本地服务有同类限制。阻断这些通道留待后续。
- Landlock 的 ABI 3 文件规则不覆盖某些元数据操作，例如 `chmod`、`chown`、 `setxattr` 和
  `utime`。本地 MCP 进程与完全访问档位的命令无沙箱。
- 允许写入的例外和额外目录配置见
  [Runner 命令沙箱指南](https://tulipe1735.github.io/Prism/docs/guide/permissions/#sandbox)。
