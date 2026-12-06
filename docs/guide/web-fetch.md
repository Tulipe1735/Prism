# 网页读取与 Notion 工作流

## 读取公开网页

在工作台的会话里粘贴公开网页地址，告诉 Agent 需要提取什么。服务端通过 `web_fetch`
读取页面的标题和正文。

也可以在桌面浏览器中打开工作台的「设置」，把「将当前网页带入 Prism」的代码保存为浏览器书签的网址。浏览网页时点击书签，Prism 会通过
`/new?url=<页面>` 打开新会话并预填网址。检查消息后再发送。

服务端只抓取默认端口上的公开 HTTP 和 HTTPS 页面。它拒绝私有地址和云元数据地址，并为每次重定向重新解析、验证并固定连接地址。单次获取最多等待 20 秒、跟随五次重定向、读取 2
MB 响应和返回 50,000 字符正文。返回内容会注明正文是否截断。

如果网页只在你的电脑上可访问，可以明确要求 Agent 通过选中的 Runner 用 `curl`
读取。命令仍可访问选中 Runner 所在环境的网络。平台和档位决定命令可直接写入的位置，详见
[Runner 命令沙箱](runner-sandbox.md)。

## 安装 Skill

在「设置 →
Skills」输入公开 GitHub 仓库（`owner/repo`）、仓库网址、目录链接，或公开 npm 包（例如
`npm:@scope/package@1.2.3`）。也可以粘贴 npmjs.com 或 npmx.dev 的包链接。选择要安装的
`SKILL.md`。每份 Skill 需要 YAML frontmatter 中的 `name` 和 `description`，最大 5
MB，不能包含二进制可执行文件。安装记录保留来源、目录、commit
SHA（GitHub）或精确版本与归档完整性值（npm），以及内容哈希。npm 导入仅解包 Skill 文件，安装时不会安装依赖或运行 npm 生命周期脚本。省略 npm 版本时使用
`latest`，也可以指定标签。点「更新」才重新解析分支或 npm 标签；指定的精确版本保持固定。也可以停用或删除 Skill。

启用的 Skill 会出现在 Agent 的索引中。Agent 可直接读取指令；指定 Runner 加载时，支持文件同步到
`~/.prism-runner/skills/<name>@<revision>/`。GitHub 使用 commit
SHA，npm 使用 Skill 内容哈希。使用与服务端同一版本构建的 Runner。Skill 脚本通过
`run_command` 执行，遵守 Runner 的权限范围和审批模式。

CLI-Anything 的包内 skill 从 **Runner** 面板导入，安装后也在 **Skills**
中管理。[在 Runner 上使用 CLI-Anything](runner-cli-anything.md)

## 连接远程 MCP

在「设置 → 远程 MCP」添加公开 HTTPS Streamable
HTTP 端点。选择 OAuth 后，点「授权」，在第三方页面同意连接，再回到 Prism 点「完成授权」。选择 Bearer
Token 时，在添加连接时填写令牌。服务端加密保存凭据，支持 OAuth 动态客户端注册、PKCE 和令牌刷新。

Notion 的端点为
`https://mcp.notion.com/mcp`，选择 OAuth。完成后点「测试连接」检查可用工具数量。[Notion MCP 文档](https://www.notion.com/help/notion-mcp)

在 jyywiki 页面点击书签，在草稿中补充要用的笔记 Skill 和要写入的 Notion 测试页面。发送后，检查 Agent 的工具结果，并在 Notion 打开目标页面核对笔记。
