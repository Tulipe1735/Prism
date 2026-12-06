---
title: 网页、Skills 与远程 MCP
parent: 使用指南
nav_order: 3
---

# 网页、Skills 与远程 MCP
{: .no_toc }

这三项都在服务端或账号里，不依赖某台 Runner。

1. TOC
{:toc}

## 读取公开网页 {#web-fetch}

在会话里粘贴公开网页地址，告诉 Agent 要提取什么。服务端通过 `web_fetch` 读取页面的标题和正文。

### 书签小工具

在桌面浏览器里打开工作台的「设置」，把「将当前网页带入 Prism」的代码保存为书签网址。浏览网页时点这个书签，Prism 会通过 `/new?url=<页面>` 打开新会话并预填网址。检查消息后再发送。

### 限制

- 只抓取默认端口上的公开 HTTP 和 HTTPS 页面。
- 拒绝私有地址和云元数据地址，每次重定向都重新解析、验证并固定连接地址。
- 单次最多等 20 秒、跟随 5 次重定向、读取 2 MB 响应、返回 50,000 字符正文。返回内容会注明正文是否被截断。

只在你电脑上能访问的网页，可以明确让 Agent 在选定的 Runner 上用 `curl` 读取。命令照常按 Runner 的[权限与审批](permissions.md)执行。

## 安装 Skill {#skills}

Skill 装在你的账号里，所有设备共享，见 [ADR 0002](../reference/adr.md)。

在「设置 → Skills」输入下面任意一种来源，然后选择要安装的 `SKILL.md`：

- 公开 GitHub 仓库 `owner/repo`、仓库网址或目录链接。
- 公开 npm 包，例如 `npm:@scope/package@1.2.3`，或 npmjs.com、npmx.dev 的包链接。省略版本时用 `latest`，也可以指定标签。

要求和记录：

- 每份 Skill 的 YAML frontmatter 里要有 `name` 和 `description`，最大 5 MB，不能包含二进制可执行文件。
- 安装记录保存来源、目录、commit SHA（GitHub）或精确版本与归档完整性值（npm），以及内容哈希。
- npm 导入只解包 Skill 文件，不安装依赖，不运行 npm 生命周期脚本。
- 点「更新」才重新解析分支或 npm 标签；指定的精确版本保持不变。也可以停用或删除 Skill。

启用的 Skill 出现在 Agent 的索引里。Agent 能直接读取指令；指定在某台 Runner 上加载时，支持文件同步到 `~/.prism-runner/skills/<name>@<revision>/`（GitHub 用 commit SHA，npm 用内容哈希）。Skill 脚本经 `run_command` 执行，遵守 Runner 的权限范围和审批模式。

CLI-Anything 自带的 Skill 从 Runner 面板导入，见 [CLI-Anything](cli-anything.md)。

## 连接远程 MCP {#remote-mcp}

在「设置 → 远程 MCP」添加公开的 HTTPS Streamable HTTP 端点。

- **OAuth**：点「授权」，在第三方页面同意连接，回到 Prism 点「完成授权」。支持动态客户端注册、PKCE 和令牌刷新。
- **Bearer Token**：添加连接时填写令牌。

服务端加密保存凭据。添加后点「测试连接」查看可用工具数量。

### 例子：网页笔记写进 Notion

1. 添加 Notion 的端点 `https://mcp.notion.com/mcp`，选 OAuth 并完成授权。[Notion MCP 文档](https://www.notion.com/help/notion-mcp)
2. 安装一个整理笔记的 Skill。
3. 在要记笔记的网页上点书签小工具，在草稿里补充要用的 Skill 和要写入的 Notion 页面。
4. 发送后检查 Agent 的工具结果，再到 Notion 打开目标页面核对。
