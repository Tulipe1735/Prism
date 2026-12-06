# Skill 安装在用户账号中

后续版本增加了 npm 安装和从 Runner 导入 CLI-Anything
skill。两种来源都沿用本决策的账号存储方式。[ADR 0008](0008-cli-anything-through-run-command.md)

Skill 只有一个来源：用户在工作台的 Skills 面板中安装（上传或 GitHub 公开仓库），存放在服务端账号里，所有设备共享；Agent 上下文只放已启用 skill 的索引，带脚本的 skill 在首次使用时同步到对应 Runner 的缓存目录执行。我们放弃了浏览器本地存储（只属于一台设备的一个浏览器，服务端的 Agent 循环读不到，任务进行中关掉页面就会中断），也放弃了从 Runner 文件系统发现 skill（每个 Runner 各一套，跨设备不一致）。

## Consequences

- 从 GitHub 安装的 skill 固定在安装时的 commit，只有用户点更新才重新拉取。
- Skill 脚本是不可信代码，同步到 Runner 不需要审批，但执行仍经 `run_command`
  走审批模式。
