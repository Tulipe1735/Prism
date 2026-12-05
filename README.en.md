# Prism

English | [简体中文](README.md)

**Prism is being rewritten as a multi-user web agent service.**

Open Prism in a phone or desktop browser. The agent runs on the Server and, through
Runners you connect on your own machine, executes commands and file operations in
Windows PowerShell or WSL bash. Capabilities come from built-in tools, MCP and skills.

The web rewrite is available as an
[M1 preview](https://github.com/Tulipe1735/Prism/releases/tag/web-m1-preview.1). See the
[rewrite plan](docs/rewrite-plan.md) (Chinese) for goals and milestones,
[ADRs](docs/adr/) for decisions, and [GLOSSARY.md](GLOSSARY.md) for terms.

To run the workbench from source and connect Windows and WSL Runners, see the
[M1 acceptance guide](docs/guide/m1-preview.md) (Chinese).

For the previous Windows desktop workbench, use
[v0.6.1](https://github.com/Tulipe1735/Prism/releases/tag/v0.6.1); it no longer receives
updates.

## Security

A Runner executes commands sent by the agent on your machine. With `root-write` on
supported Linux, WSL and macOS systems, the OS confines direct command writes to the
root directory and allowed locations. Commands retain read access outside the root and
can still delegate writes to local services. Windows and environments where the sandbox
is unavailable run commands without OS write confinement. High-risk command detection is
a guardrail against mistakes. Connect Runners only to a Prism Server you trust. See the
[Runner command sandbox guide](docs/guide/runner-sandbox.md) (Chinese). A browser
configured as a Runner-local MCP server runs outside the sandbox, and one that takes
over your signed-in Chrome can act on every site you are signed in to; see the
[Runner browser guide](docs/guide/runner-browser.md) (Chinese). Desktop control
configured as a Runner-local MCP server also runs outside the sandbox, can start any
program and reads window contents on your desktop; see the
[Runner desktop guide](docs/guide/runner-desktop.md) (Chinese).

## License

MIT License.
