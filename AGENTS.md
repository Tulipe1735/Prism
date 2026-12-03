# AGENTS.md — Prism

Prism is a multi-user web agent service. The agent loop runs on the **Server**; each
user connects **Runners** — local processes, one per environment and shell — that
execute commands and file operations on the user's own machine. Capabilities come from
four built-in tools (`run_command`, `read_file`, `write_file`, `edit_file`), MCP servers
and skills.

The repository is mid-rewrite. Read these before changing anything:

- [GLOSSARY.md](GLOSSARY.md) — the domain language. Name things in code, docs, tests and
  issues with its terms.
- [docs/rewrite-plan.md](docs/rewrite-plan.md) — target layout, milestones, the current
  milestone's acceptance criteria, and what to recover from `v0.6.1`.
- [docs/adr/](docs/adr/) — decisions that look surprising without their reasons. Read
  before proposing an alternative architecture; add one when a decision is hard to
  reverse, surprising, and the result of a real trade-off.

When changing the model client, read the
[DeepSeek integration notes](docs/models/deepseek-flash.md) for verified API behavior.

## Trust Boundary

The Server can reach every online Runner, so the Runner is where safety is enforced.

- The Runner owns its permission scope, including the root directory, level, and extra
  writable directories. Only the user on that machine sets it. The Server may switch a
  Runner's approval mode and nothing else.
- The Runner validates every Server message against `packages/protocol` before acting
  and resolves every file path against its root directory.
- The Runner applies OS write confinement to root-write commands when available and
  reports when it is unavailable. High-risk command detection is a guardrail.
- Model keys and MCP OAuth tokens stay encrypted at rest and stay on the Server.
  Responses to the browser carry only whether a secret is set.
- `web_fetch` refuses private and metadata addresses and re-checks after every redirect.
- Skill scripts are untrusted code. They run only through `run_command` under the
  Runner's approval mode.
- Each user reaches only their own Runners, sessions, skills and secrets.

## Agent Runtime

- One agent loop. Tools that touch a machine carry an explicit `runner`; an offline or
  unknown Runner yields an explicit error, and the call stays on the Runner the agent
  chose.
- Keep model interaction, tool dispatch, approval, error reporting and termination as
  separate steps with structured events and machine-checkable outcomes.
- Session logs keep the parent/child tree; compaction keeps the original entries.

## Engineering Principles

- Remove obsolete internal APIs and paths outright; the rewrite carries no compatibility
  layers.
- Choose the simplest implementation that fully meets the current milestone. Add an
  extension point only when a concrete milestone needs it.
- Prefer existing dependencies and established libraries over custom infrastructure.
- Keep modules cohesive: Server, Runner, web and protocol each own their responsibility.
- An interface change updates its protocol schema, its callers and its docs together.

## Workbench UI

- Mobile layout is a first-class target from M1.
- Let the layout do the explaining; add secondary labels and descriptions only when the
  layout cannot.
- Preserve unsent drafts when navigating between views.
- Surface offline Runners, failed MCP connections and refused actions explicitly.

## Testing

Test boundaries, not only successful flows. Changes to the Runner, protocol or approvals
cover: root-directory confinement, high-risk detection, approval in both modes, offline
Runner errors, cancellation and timeout, token revocation, and cross-user isolation.

Use the scripts in `package.json` for type-checking, linting, formatting, building and
testing.

## Documentation

- `GLOSSARY.md` holds domain terms only; ADRs hold decisions; `docs/rewrite-plan.md`
  holds the target. Guides and references describe implemented behavior only — when a
  plan item ships, document it there and remove it from the plan.
- Keep this file to durable engineering constraints.

## Communication Style

Use an ADHD-friendly style in user-facing responses.

- Put conclusions and recommended actions first.
- Prefer short paragraphs and clear sections.
- Explain one idea at a time.
- Use concrete examples and trace real state changes where useful.
- Keep technical terminology consistent.
- Avoid filler, unnecessary repetition, and ambiguous references.
- Preserve technical depth without unnecessary complexity.
