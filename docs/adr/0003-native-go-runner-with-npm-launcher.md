# Runner 使用 Go 二进制，由 npm 启动器分发

Runner 只保留 `apps/runner/native/`
中的 Go 实现。构建脚本生成目标平台的二进制，用户直接运行时无需安装 Node.js。npm 安装包继续提供
`prism-runner connect` 入口，启动器把参数和终端交给包内的二进制。

## Consequences

- 从源码构建 Runner 需要 Go
  1.24 或更新版本。npm 安装包包含目标平台的二进制，使用 npm 启动器时需要 Node.js。
- 服务端发给 Runner 的 WebSocket 帧和设备码响应由 `packages/protocol`
  定义。Runner 在处理消息前使用构建时嵌入的 JSON Schema 校验服务端输出。修改协议后用
  `pnpm runner:schema` 更新生成文件，`pnpm test` 会检查两者是否一致，并运行 Go 测试。
- 命令仍由当前环境的 shell 执行，高风险命令判定是防误操作的护栏。命令写入约束见
  [ADR 0004](0004-root-write-command-sandbox.md)。
