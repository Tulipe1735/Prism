# Prism

English | [简体中文](README.md)

A multi-user web agent service. Open the workbench in a phone or desktop browser. The
agent runs on the Server and, through Runners you connect on your own machine, executes
commands and file operations in Windows PowerShell or WSL bash. Capabilities come from
built-in tools, MCP and skills.

**Docs (Chinese): <https://tulipe1735.github.io/Prism/>**

- [Deploy and connect](https://tulipe1735.github.io/Prism/deploy.html): start the Server
  and workbench, connect Runners
- [Permissions and approval](https://tulipe1735.github.io/Prism/guide/permissions.html):
  what the agent can do on your machine
- [Status](https://tulipe1735.github.io/Prism/status.html): milestones and acceptance
- [Architecture decision records](docs/adr/)

## Layout

| Path                | Contents                                                         |
| ------------------- | ---------------------------------------------------------------- |
| `apps/web`          | Next.js workbench, mobile layout first                           |
| `apps/server`       | Server: agent loop, sessions, secrets, Runner relay              |
| `apps/runner`       | Go Runner, shipped as the npm package `@tulipe1735/prism-runner` |
| `packages/protocol` | zod protocol shared by all three                                 |

## Security

A Runner executes commands sent by the agent on your machine. Connect Runners only to a
Prism Server you trust, and read
[Permissions and approval](https://tulipe1735.github.io/Prism/guide/permissions.html)
first.

## License

MIT License.
