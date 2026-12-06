# Prism 文档站

这个分支只存放 Prism 的文档站源码，发布在 <https://tulipe1735.github.io/Prism/>。代码、README、AGENTS.md 和 ADR 在 `main` 分支。

文档站用 [Fumadocs](https://fumadocs.dev)（Next.js 静态导出）构建。推送到 `gh-pages` 后，GitHub Actions 构建 `out/` 并发布到 GitHub Pages。

## 本地编辑

在主仓库旁边检出本分支，然后启动开发服务器：

```sh
git worktree add ../prism-docs gh-pages
cd ../prism-docs
pnpm install
pnpm dev
```

打开 <http://localhost:3000/Prism/docs>。页面在 `content/docs/`，侧栏顺序由各目录的 `meta.json` 决定。图表用 ``<Mermaid chart={`...`} />``。

推送前运行 `pnpm build`，确认静态导出成功。
