# Prism

English | [简体中文](README.md)

A multi-user web agent service. Open the workbench in a phone or desktop browser. The
agent runs on the Server and, through Runners you connect on your own machine, executes
commands and file operations in Windows PowerShell or WSL bash. Capabilities come from
built-in tools, MCP and skills.

**Docs (Chinese): <https://tulipe1735.github.io/Prism/>**

## Quick start

You need Node.js 22.18+, pnpm, Go 1.24+ and a Postgres database.

```sh
git clone https://github.com/Tulipe1735/Prism.git && cd Prism
pnpm install --frozen-lockfile
cp apps/server/.env.example apps/server/.env    # set DATABASE_URL; generate both secrets with openssl rand -base64 32
cp apps/web/.env.example apps/web/.env.local

# Start the Server (:8787) and the workbench (:3000) in two terminals
pnpm --filter @prism/server exec node --env-file=.env src/main.ts
pnpm --filter @prism/web dev

# Create an invite link, open it in the browser and sign up
pnpm --filter @prism/server invite you@example.com

# Build and connect a Runner: choose the root directory and level, then confirm the device code in the workbench
pnpm --filter @tulipe1735/prism-runner build
./apps/runner/dist/prism-runner connect --server http://localhost:8787
```

After signing in, set an OpenAI-compatible base URL, model name and model key under
Settings in the workbench, and start a conversation. For phone access, release packages
and connecting Runners at Windows sign-in, see
[Deploy and connect](https://tulipe1735.github.io/Prism/docs/deploy/).

### Let a coding agent set it up

Send this prompt to a coding agent on your machine (Claude Code, Codex and so on)
running in a WSL, Linux or macOS terminal. It stops and waits whenever you need to sign
in or confirm something.

```text
Set up Prism from source on this machine and connect one Runner. Work through the steps in order and report the result of each; stop and wait whenever I need to act.

1. Check for git, Node.js 22.18 or later, pnpm, Go 1.24 or later and openssl. If anything is missing, tell me how to install it; do not install it yourself with sudo.
2. Clone https://github.com/Tulipe1735/Prism to ~/prism (skip if it exists) and run pnpm install --frozen-lockfile in the repository root.
3. Prepare Postgres. If Docker is available, run:
   docker run -d --name prism-postgres -e POSTGRES_USER=prism -e POSTGRES_PASSWORD=prism -e POSTGRES_DB=prism -p 5432:5432 postgres:16
   If the container exists, run docker start prism-postgres instead. Without Docker, ask me for a connection string.
4. Copy apps/server/.env.example to apps/server/.env and fill PRISM_SECRET_KEY and PRISM_AUTH_SECRET with two separate values from openssl rand -base64 32. Copy apps/web/.env.example to apps/web/.env.local. Keep the other defaults and do not overwrite an existing .env.
5. Start the Server and the workbench in the background, logging to ~/prism/server.log and ~/prism/web.log:
   pnpm --filter @prism/server exec node --env-file=.env src/main.ts
   pnpm --filter @prism/web dev
   Wait until http://localhost:8787 and http://localhost:3000 both respond.
6. Ask for my email, run pnpm --filter @prism/server invite <my email> and send me the invite link. Continue once I have signed up and signed in in the browser.
7. Run pnpm --filter @tulipe1735/prism-runner build. Ask me for the Runner's root directory (default ~/prism-workspace; create it if missing) and level (default root-write), then start it in the background and pass my answers on standard input:
   printf '%s\n%s\n' "<absolute root path>" "<level>" | ./apps/runner/dist/prism-runner connect --server http://localhost:8787 > ~/prism/runner.log 2>&1
8. Find the device-code link and code in ~/prism/runner.log, send them to me and wait for me to confirm in the workbench. Once the log shows Connected to, tell me to set the model base URL, model name and model key under Settings in the workbench to start a conversation.
```

## Layout

| Path                | Contents                                                         |
| ------------------- | ---------------------------------------------------------------- |
| `apps/web`          | Next.js workbench, mobile layout first                           |
| `apps/server`       | Server: agent loop, sessions, secrets, Runner relay              |
| `apps/runner`       | Go Runner, shipped as the npm package `@tulipe1735/prism-runner` |
| `packages/protocol` | zod protocol shared by all three                                 |

Design decisions are in [docs/adr/](docs/adr/).

## Security

A Runner executes commands sent by the agent on your machine. Connect Runners only to a
Prism Server you trust, and read
[Permissions and approval](https://tulipe1735.github.io/Prism/docs/guide/permissions/)
first.

## License

MIT License.
