# AGENTS.md — OnMyAssist

Instructions for any AI agent working in this repository. Read this file
before changing code, and follow the skills below.

## Skill workflow

- Use **Graphify** to explore the codebase. Query the existing graph first
  when available. Otherwise, follow Graphify's guidance on when to search
  files directly or build a graph.
- Use **Ponytail** when writing or changing code. Make the smallest change
  that fully solves the task and reuse existing code where it fits.
- Use **Caveman** to draft concise user-facing responses. Apply **Unslop**
  before sending to remove filler and awkward phrasing while preserving
  technical details.

Load each skill when its step applies. Use the skill loader if available,
or read the skill's `SKILL.md` in the user skills directory. If a skill
cannot be loaded, say so once and follow the guidance above.

## JS Mastery Pro skills in Muse

The JS Mastery Pro workflow skills (`scope`, `audit`, `architect`,
`develop`, `check`, `test`, `document`, `sync`, `debug`) are installed for
Muse at `~/.config/muse/skills/<name>/SKILL.md`. Muse has no
`/scope`-style slash command; its native forms are `/skill <name> [prompt]`
and the `/skills` picker. In the Muse TUI, an unknown `/name` can still be
sent with **Send as prompt**.

A plain message starting with `/scope`, `/audit`, `/architect`, `/develop`,
`/check`, `/test`, `/document`, `/sync`, or `/debug` is a skill invocation:
load that skill before doing anything else (skill loader, else read its
`SKILL.md` and the files it references relative to its own folder), then
follow it, treating the rest of the message as its argument (for example
`verify` in `/check verify`). Never answer that `/<name>` is not a command.
The name must match exactly, with nothing appended.

## Project shape

- `client/` — React 19 + Vite 7 app (React Router). Dev server on port
  5180; Vite proxies `/api` to the server on port 4000.
- `server/` — Node.js + Express 5 API with MariaDB/MySQL.
- `shared/` — validation and trip rules shared by client and server.
- `docs/scope/` — what to build. `docs/specs/` — approved designs.
  `docs/reviews/` — past review and verification records. Read the
  relevant spec before changing the behavior it covers.

## Commands

```bash
npm install --include=dev
npm run db:setup          # create/upgrade DB from server/.env, seed demo data
npm run dev               # API on 4000 + web on 5180
npm run build             # production client bundle in client/dist
npm test --workspace server   # needs isolated MySQL via OMA_TEST_DB_* (port 3399)
npm test --workspace client   # vitest component/helper tests
```

Production mode (`npm run build` then `npm start`) serves the built site
and the API together on port 4000. Make sure `CORS_ORIGIN` in
`server/.env` includes the exact web origin browsers will use, or the
same-origin site will be blocked.

## Working notes

- Run `npm run db:setup` after schema changes so tables and columns the
  code expects actually exist in the database.
- Server tests create disposable databases. Never point them at the main
  development database.
- Demo accounts (`customer`, `employee`, `admin`) are seeded only outside
  production with `DEMO_SEED=true`; fresh seeds must change password at
  first sign-in.
- Keep changes scoped to the task. Do not rewrite specs or scope files
  unless the task asks for it.
