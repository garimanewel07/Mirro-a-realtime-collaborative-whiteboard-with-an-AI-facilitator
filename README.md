# Mirro

A realtime whiteboard for teams with an AI facilitator. Many people edit one infinite canvas at once, offline edits merge when you reconnect, and the facilitator groups sticky notes, draws diagrams from text, summarises the board and reviews system designs.

**Stack:** React (Vite), Node.js (Express, ws), Yjs (CRDT), PostgreSQL, Redis, Claude or Gemini API. Plain JavaScript.

## Try it live

https://mirro-f21j.onrender.com (free hosting: the first visit can take up to a minute)

Test logins, all with the password `mirro-demo`:

| Email | Role |
|---|---|
| `owner@demo.mirro.app` | owner |
| `editor@demo.mirro.app` | editor |
| `commenter@demo.mirro.app` | commenter |
| `viewer@demo.mirro.app` | viewer |

They share the board "Sprint retro (demo)". You can also create your own account.

## Feature status

| Feature | Status |
|---|---|
| M1 Workspaces, boards, 4 roles checked on the server, share links | Done |
| M2 Canvas, shapes, connectors, frames, personal undo and redo | Done |
| M3 Realtime sync, cursors and names, offline merge | Done, tried with 12 browsers on the live site |
| M4 Snapshots, version history, 2,000 objects | Done. On the free live server, opening took 1.5 to 2.2 s |
| M5 Comments, mentions, notifications | Done |
| M6 Cluster, text to diagram, summary | Done. The model needs an API key; without one, built-in rules answer and the panel says so |
| G1 PNG, SVG, PDF export and templates. G2 smooth panning | Done |
| Bonus: voice notes | Done, uses the browser's speech recognition. Tested with simulated speech only |
| Bonus: AI design critique as comments | Done, same engine as M6 |
| Bonus: two servers with Redis | Done, runs with Docker Compose. The live site has one server |

## Run it

You need Node 20+ and Docker.

```bash
cp .env.example .env                       # add GEMINI_API_KEY (free) or ANTHROPIC_API_KEY for real AI
docker compose up -d postgres pgadmin redis
npm install
npm run build
npm start                                  # server + AI worker on http://localhost:3001
```

For development, run `npm run dev:server`, `npm run dev:worker` and `npm run dev:web` in three terminals and open http://localhost:5173.

To run the full setup (two servers behind nginx, joined by Redis, and a separate worker): `docker compose --profile app up --build`, then open http://localhost:8088.

**pgAdmin:** http://localhost:5051, `admin@mirro.com` / `admin`. Add a server with host `postgres`, port `5432`, user, password and database `mirro`.

## Architecture

More detail, the data model and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md).

```
 Browser (React canvas)
   Yjs document + IndexedDB (offline)
      │ REST /api            │ WebSocket /yjs/<board>
      ▼                      ▼
 ┌─────────────────────────────────┐   Redis pub/sub   ┌──────────┐
 │ Server: API + realtime sync     │◄─────────────────►│ Server 2 │
 └───────┬─────────────────────────┘                   └──────────┘
         ▼
 ┌─────────────────────────────────┐  takes jobs   ┌───────────┐      ┌────────┐
 │ PostgreSQL                      │◄─────────────►│ AI worker │─────►│ Claude │
 │ users, updates, snapshots, jobs │ writes result └───────────┘      └────────┘
 └─────────────────────────────────┘
```

| Part | Where to start reading |
|---|---|
| Board data model, shared by browser and server | `packages/shared/src/model.js` |
| Open boards in memory, saving, syncing | `apps/server/src/live-boards.js` |
| Storage: updates, snapshots, compaction | `apps/server/src/board-store.js` |
| Fast first load: board data is requested while the app code downloads | `apps/web/index.html`, `getBoardState` in `apps/web/src/api.js` |
| WebSocket and its permission check | `apps/server/src/socket.js` |
| Permission rules | `apps/server/src/permissions.js` |
| AI results, restore, undo for everyone | `apps/server/src/shared-edits.js`, `ai-jobs.js` |
| AI worker, one file per feature | `apps/worker/src/tasks/` |
| Browser connection, offline, undo | `apps/web/src/board/useBoard.js` |
| Canvas input and drawing | `apps/web/src/board/Canvas.jsx`, `draw.js` |

## How the hard parts work

### How the CRDT resolves a conflict

A board is a Yjs document. Every object is its own `Y.Map`, and its text is a `Y.Text`:

```
objects: Y.Map
  "<id>": Y.Map { type, x, y, w, h, fill, ..., text: Y.Text }
```

- **Different objects, or different fields of one object:** no conflict. If I move a note while you recolour it, both changes stay.
- **Text of one note:** merged character by character, so two people can type in the same note.
- **The same field at the same moment** (we both drag one note): one value wins. Yjs orders the two writes by a logical clock and client id, never by wall-clock time, so every browser picks the same winner.
- **Delete against edit:** the delete wins. Ctrl+Z brings the object back.

Updates can arrive late, twice or in any order and the result is the same. That is why offline work simply merges: on reconnect both sides exchange a state vector ("what I already have") and send only what the other misses.

### How snapshots and updates are stored

- `board_updates`: each change is appended as a small binary row. While one insert runs, new changes are merged and written together. The REST API answers only after its change is on disk.
- `board_snapshots`: one merged state per board. After 200 rows, or when a board has been closed for a minute, the rows are folded into the snapshot and deleted in one transaction. Only the exact rows that were merged are deleted, and an advisory lock stops two servers from compacting the same board.
- `board_versions`: named copies for the history panel, saved by hand or automatically every 10 minutes of activity.

Opening a board loads the snapshot plus the rows after it, in a single query, so a compaction on another server can never be seen half done. Restoring a version is a normal forward edit that changes only what differs. History is never rewritten, so someone who is offline can still merge later. The state before the restore is saved first.

### How an AI edit stays undoable for everyone

1. The API stores a job with a plain copy of the board. The worker takes it (`FOR UPDATE SKIP LOCKED`), asks the model *what* to do, and code decides *where* things go. It stores a list of operations and never touches the board.
2. A server applies all operations in **one CRDT transaction** and writes one entry in a second map, `sharedEdits`, in the same transaction.
3. Each browser has its own `Y.UndoManager`. It records your own edits, plus any transaction that contains a `sharedEdits` entry. So the AI edit becomes one step on everybody's undo stack, and Ctrl+Z works for the person who asked and for teammates.
4. For people who open the board later, the facilitator panel has "Undo for everyone". The server kept each field's value before and after, and only reverts fields that still hold the AI's value, so later edits by people are kept.

### Permissions

Roles are owner, editor, commenter, viewer. A role on a board overrides the role in its workspace. REST routes check with `requireBoardRole(...)`. The WebSocket checks **every** incoming edit, so a viewer with a modified client still cannot write. When a role changes, open connections are updated at once.

### Performance

The canvas draws only what is on the screen, caches text layout, and redraws at most once per frame. On an M-series MacBook, `npm test` measures a 2,000-object board opening in about 250 ms and panning at 60 fps with everything visible.

## Hooks for automated tests

Enabled with `EVAL_MODE=1`.

| Request | Result |
|---|---|
| `POST /api/eval/session` | `{ board_id, owner_token, editor_token, commenter_token, viewer_token }` |
| `GET /api/boards/{id}/objects` | `{ objects: [{ id, type, x, y, w, h, text, ... }] }` |
| `POST /api/boards/{id}/objects` | `{ id }` |
| `PATCH /api/boards/{id}/objects/{objectId}` | changes only the given fields |

Send `Authorization: Bearer <token>`. To open a board in a browser as one of these users, use `/board/{board_id}?token=<token>`; each tab can be a different user.

## Tests

```bash
npx playwright install chromium     # once; or set CHROME_CHANNEL=chrome to use your own Chrome
npm run build
npm test
```

The tests start their own servers and use a separate `mirro_test` database. They cover six browsers on two servers editing at once, offline edits after a reload, undo, roles over REST and WebSocket, a server crash, the AI features and the 2,000-object board.

## Deploy

**Render:** push to GitHub, choose New > Blueprint, pick the repository. `render.yaml` creates the app and a database on free plans. No API key is needed; to use a real model instead of the built-in rules, add `GEMINI_API_KEY` (free plan) or `ANTHROPIC_API_KEY` under the service's Environment settings. A free app sleeps after 15 quiet minutes and takes about a minute to wake.

**Anywhere with Docker:** build the `Dockerfile` and set `DATABASE_URL`, `JWT_SECRET` and `EVAL_MODE` (`GEMINI_API_KEY` or `ANTHROPIC_API_KEY` is optional). The container runs the server and the worker. For more than one server, also set `REDIS_URL`.

The host must support WebSockets and long-running processes, so serverless platforms do not work.

## AI usage log

AI coding tools wrote most of the code in this repository.

| Tool | Used for |
|---|---|
| opencode | First version of the project from the brief |
| Claude Code | Reviewed that version and rewrote most of it: CRDT model, sync server, storage, permissions, AI worker, canvas and tests. Also fixed bugs, improved loading speed, checked the live site and wrote these documents |

In the product, the facilitator can use Claude or Gemini (see Feature status).

## Known limits

- Without an API key the facilitator uses built-in keyword rules and says so in the panel.
- Voice notes use the browser's speech recognition: Chrome, Edge and Safari, over HTTPS or on localhost.
- Pinch zoom works on trackpads. On touch screens use the zoom buttons.
