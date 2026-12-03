# 云端 Agent 循环与本地 Runner

Prism 从“本地 Cordis 内核 +
Electron 工作台”改为多用户网页服务：Agent 循环、会话与用户自带的模型密钥位于长期运行的服务端；用户在自己电脑的每个环境（Windows
PowerShell、WSL
bash，之后 macOS）各运行一个 Runner，Runner 主动出站连接服务端，代为执行命令与文件操作，由 Agent 按需选择 Runner。我们放弃了 VS
Code
Tunnels 式的本地循环（改动更小、密钥留在本机），因为目标是多用户、一个会话调度多个 Runner，且能力来源改为 MCP、skill 与 shell，不再需要本地插件宿主。Cordis、Creator
Mode、插件系统与 Electron 随之删除；先删旧代码再建新结构，不保留兼容层。

## Consequences

- 服务端一旦被攻破即可触达所有在线 Runner，因此权限边界（允许的根目录与档位）由 Runner 在本地设定并强制执行，服务端无法修改；云端审批只是第二道防线。
- Runner 约束文件工具的路径。M1 中 shell 命令的约束来自档位和审批。后续的命令写入约束见
  [ADR 0004](0004-root-write-command-sandbox.md)。
- 审批经服务端转发，被攻破的服务端可以伪造批准。
- 模型密钥只能保存在服务端（加密存储），用户在网页中填写。
- 重写期间不存在可用的旧产品。
