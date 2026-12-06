# Prism 文档站

这个分支只存放 Prism 的文档站源码，发布在 <https://tulipe1735.github.io/Prism/>。代码、README、AGENTS.md 和 ADR 在 `main` 分支。

GitHub Pages 直接用 Jekyll 构建本分支，主题是 [just-the-docs](https://just-the-docs.com)。改完 Markdown 推送到 `gh-pages` 即可发布。

在主仓库旁边检出本分支：

```sh
git worktree add ../prism-docs gh-pages
```
