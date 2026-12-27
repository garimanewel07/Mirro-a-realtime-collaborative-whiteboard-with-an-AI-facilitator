# Mirro architecture

Mirro is a realtime whiteboard. Many people edit one board at once, also offline, and an AI facilitator adds its results as normal edits.

## Overview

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

The worker uses Claude or Gemini when a key is set. Without a key, or when the model fails, it uses simple built-in rules, and the panel says so.

## Services

| Service | Job |
|---|---|
| Web client (`apps/web`) | React app that draws the board on a canvas and keeps an offline copy |
| Server (`apps/server`) | REST API, login, permissions, and realtime sync over WebSocket |
| AI worker (`apps/worker`) | Separate process that runs AI jobs in the background |
| PostgreSQL | Users, boards, updates, snapshots, versions, comments and the AI job queue |
| Redis (optional) | Passes edits and cursors between servers when there is more than one |

## Data model

PostgreSQL tables:

| Table | Holds |
|---|---|
| `users` | Name, email, password hash |
| `workspaces`, `workspace_members` | Teams, and each person's role |
| `boards`, `board_members` | Boards, share link, and roles for a single board |
| `board_updates` | Small CRDT changes, in order |
| `board_snapshots` | One merged CRDT state per board |
| `board_versions` | Saved copies for the history panel |
| `comments`, `notifications` | Threads, mentions, and who was told |
| `ai_jobs` | Job queue: status, progress, result, and what is needed to undo it |

The objects on a board are not table rows. They live inside the CRDT document, described next.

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

## What runs where

- **Live site:** one container on Render's free plan runs the server and the worker as two processes, with one PostgreSQL database. Redis is not used there.
- **`docker compose --profile app up --build`:** two servers behind nginx, joined by Redis, and a separate worker.

## Trade-offs

- Whole boards are kept in server memory while open. This is fast and simple; very large boards would need splitting.
- PostgreSQL is also the job queue. That is one service less to run, and enough for this load.
- When two people change the same field at the same moment, one value wins. Text is the exception: it is merged.
