# Prism

English | [简体中文](README.md)

**Prism is being rewritten as a multi-user web agent service.**

Open Prism in a phone or desktop browser. The agent runs on the Server and, through
Runners you connect on your own machine, executes commands and file operations in
Windows PowerShell or WSL bash. Capabilities come from built-in tools, MCP and skills.

The rewrite happens on the `rewrite` branch and has no usable release yet. See the
[rewrite plan](docs/rewrite-plan.md) (Chinese) for goals and milestones,
[ADRs](docs/adr/) for decisions, and [GLOSSARY.md](GLOSSARY.md) for terms.

For the previous Windows desktop workbench, use
[v0.6.1](https://github.com/Tulipe1735/Prism/releases/tag/v0.6.1); it no longer receives
updates.

## Security

A Runner executes commands sent by the agent on your machine. Commands currently run
without an OS sandbox: the root directory confines file tools only, and high-risk
command detection is a guardrail against mistakes. Connect Runners only to a Prism
Server you trust.

## License

MIT License.
