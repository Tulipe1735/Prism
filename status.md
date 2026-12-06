---
title: 项目状态
nav_order: 6
---

# 项目状态
{: .no_toc }

Prism 已进入收尾阶段：网页重写的 M1–M8 都已实现，不再规划新的里程碑。

1. TOC
{:toc}

## 里程碑

| 里程碑 | 内容 | 状态 |
| --- | --- | --- |
| M1 | 远程执行闭环：邀请注册、模型设置、Runner 设备码绑定、审批、流式输出、根目录约束、离线报错、取消与超时、令牌吊销、手机续聊 | 实机验收通过 |
| M2 | 网页读取、Skills 安装、远程 MCP（jyywiki → Notion） | 实机验收通过 |
| M3 | Runner 本地 MCP | 实机验收通过 |
| M4 | 命令沙箱（Landlock / Seatbelt） | 实机验收通过 |
| M5 | macOS Runner | 实机验收通过 |
| M6 | 浏览器（agent-browser） | 实机验收通过 |
| M7 | 桌面操作（agent-desktop） | 已实现，实机验收待完成 |
| M8 | CLI-Anything | 已实现，实机验收待完成 |

各项功能的用法见[使用指南](guide/index.md)。

## 待完成的实机验收

### M7：桌面操作

- 在 PowerShell Runner 上按[指南](guide/desktop.md)配置 agent-desktop，工作台显示 `desktop` 和 31 个工具；不写 `tools` 时显示连接失败。
- 在会话里让 Agent 用 `desktop_launch` 打开记事本、写一行字并读快照核对；「根目录内可写」档位下每次调用都弹出审批，拒绝一次后 Agent 收到拒绝。
- 停止 Runner 后，`desktop_launch` 打开的记事本仍在运行。
- 在 macOS 13+ 和 Ubuntu 24.04+ 上核对授权提示和快照。

### M8：CLI-Anything

- 在沙箱可用的 WSL Runner 和 Windows PowerShell Runner 上按[指南](guide/cli-anything.md)安装 LibreOffice CLI 和 LibreOffice 本体。工作台里两台 Runner 都显示命令名和 **导入 skill**。从其中一台导入，在 **Skills** 核对记录。
- 让 Agent 在两台 Runner 的根目录分别用这个 Skill 生成 Writer 文档并导出 PDF，核对产物。逐条审批模式下每条命令都请求审批，拒绝一次并核对 Agent 收到拒绝。批准一次向 WSL 根目录外、不在沙箱允许范围内的测试路径写入的命令，核对沙箱拒绝写入。记录运行 CLI 或上游软件需要的额外 `writableDirs`。
- 自动执行模式下，在 Runner 根目录测试 `cli-hub install`、`pip install` 和通过根目录内 `.venv` 的 pip 路径安装：前两项请求审批，第三项直接运行。
- 卸载 CLI，等一轮 Runner 扫描和工作台刷新，核对 CLI 从 Runner 面板消失。账号里仍能用已导入的 Skill，点 **更新** 时显示 CLI 已不存在。

## 没做的事

- 屏蔽 systemd 用户总线、Docker 等本地服务的套接字，限制命令沙箱外的间接写入。
- 图片附件和视觉输入。
- 多实例部署。Runner 连接保存在单个服务端进程的内存里。

## 历史

Prism 最早是 Electron 桌面工作台，最后一个版本是 v0.6.1。网页重写后桌面版停止维护，旧版的 Release 已从 GitHub 移除，源码仍可从对应的 git 标签获取。

当前唯一的 Release 是 [Web M1 预览版](https://github.com/Tulipe1735/Prism/releases/tag/web-m1-preview.1)，工作台的 Runner 面板从这里安装 Runner。
