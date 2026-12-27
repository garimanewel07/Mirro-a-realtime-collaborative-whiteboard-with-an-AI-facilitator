// How a board is stored in PostgreSQL.
//
//   board_updates    every small CRDT update, appended as it happens (fast)
//   board_snapshots  one merged state per board (keeps loading fast)
//   board_versions   named copies for the history panel
//
// Loading  = snapshot + the updates that came after it.
// Compaction = fold those updates into the snapshot and delete them.
import * as Y from 'yjs';
import { nanoid } from 'nanoid';
import { q, qAll, transaction } from './db.js';

const AUTO_VERSION_EVERY_MS = 10 * 60 * 1000;
const AUTO_VERSIONS_TO_KEEP = 30;

export async function saveUpdate(boardId, update) {
  const now = new Date().toISOString();
  await q('INSERT INTO board_updates (board_id, update_blob, created_at) VALUES ($1,$2,$3)',
    [boardId, Buffer.from(update), now]);
  await q('UPDATE boards SET updated_at=$1 WHERE id=$2', [now, boardId]);
}

// Fills `doc` from the database and returns how many loose updates there were.
// It is ONE query on purpose: Postgres then gives us one consistent picture
// even if another server is compacting this board right now.
export async function loadInto(doc, boardId) {
  const rows = await qAll(`
    SELECT 0 AS id, snapshot AS data FROM board_snapshots WHERE board_id=$1
    UNION ALL
    SELECT id, update_blob AS data FROM board_updates WHERE board_id=$1
    ORDER BY id`, [boardId]);
  doc.transact(() => {
    for (const row of rows) Y.applyUpdate(doc, row.data);
  }, 'load');
  return rows.filter((row) => row.id !== 0 && row.id !== '0').length;
}

export async function compact(boardId) {
  await transaction(async (client) => {
    // Only one server at a time may compact a given board.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [boardId]);
    const updates = (await client.query(
      'SELECT id, update_blob FROM board_updates WHERE board_id=$1 ORDER BY id', [boardId])).rows;
    if (updates.length === 0) return;
    const old = (await client.query(
      'SELECT snapshot FROM board_snapshots WHERE board_id=$1', [boardId])).rows[0];

    const doc = new Y.Doc();
    if (old) Y.applyUpdate(doc, old.snapshot);
    for (const row of updates) Y.applyUpdate(doc, row.update_blob);
    const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc));
    doc.destroy();

    const now = new Date().toISOString();
    await client.query(`
      INSERT INTO board_snapshots (board_id, snapshot, updated_at) VALUES ($1,$2,$3)
      ON CONFLICT (board_id) DO UPDATE SET snapshot=EXCLUDED.snapshot, updated_at=EXCLUDED.updated_at`,
      [boardId, snapshot, now]);
    // Delete exactly the rows we merged. Rows added meanwhile stay safe.
    await client.query('DELETE FROM board_updates WHERE id = ANY($1::bigint[])', [updates.map((u) => u.id)]);

    await saveAutoVersion(client, boardId, snapshot);
  });
}

// While compacting we already have the full state, so keep an automatic
// history entry too, at most one every 10 minutes.
async function saveAutoVersion(client, boardId, snapshot) {
  const latest = (await client.query(
    'SELECT created_at FROM board_versions WHERE board_id=$1 ORDER BY created_at DESC LIMIT 1', [boardId])).rows[0];
  if (latest && Date.now() - new Date(latest.created_at) < AUTO_VERSION_EVERY_MS) return;
  await saveVersion({ boardId, name: 'Auto-save', snapshot, userId: null, run: (...args) => client.query(...args) });
  await client.query(`
    DELETE FROM board_versions WHERE id IN (
      SELECT id FROM board_versions WHERE board_id=$1 AND created_by IS NULL
      ORDER BY created_at DESC OFFSET $2)`, [boardId, AUTO_VERSIONS_TO_KEEP]);
}

export async function saveVersion({ boardId, name, snapshot, userId, run = q }) {
  const version = { id: nanoid(), name, created_by: userId, created_at: new Date().toISOString() };
  await run('INSERT INTO board_versions (id, board_id, name, snapshot, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [version.id, boardId, name, Buffer.from(snapshot), userId, version.created_at]);
  return version;
}
