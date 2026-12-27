import { Router } from 'express';
import { nanoid } from 'nanoid';
import { q, qAll, qOne } from '../db.js';
import { requireUser } from '../auth.js';
import { requireBoardRole } from '../permissions.js';
import { sendEvent } from '../live-boards.js';
import { listBoardMembers } from './boards.js';
import { HttpError, now, route } from './helpers.js';

export const commentRoutes = Router();

const withMentions = (row) => ({ ...row, mentions: JSON.parse(row.mentions || '[]') });

commentRoutes.get('/boards/:boardId/comments', requireUser, requireBoardRole('viewer'), route(async (req, res) => {
  const rows = await qAll(`
    SELECT c.*, COALESCE(c.author_name, u.name) AS user_name FROM comments c
    JOIN users u ON u.id = c.user_id
    WHERE c.board_id=$1 AND ($2::text IS NULL OR c.object_id=$2)
    ORDER BY c.created_at`, [req.board.id, req.query.object_id || null]);
  res.json({ comments: rows.map(withMentions) });
}));

commentRoutes.post('/boards/:boardId/comments', requireUser, requireBoardRole('commenter'), route(async (req, res) => {
  const body = String(req.body.body || '').trim();
  if (!body) throw new HttpError(400, 'missing_body');

  let objectId = req.body.object_id || null;
  let parent = null;
  if (req.body.parent_id) {
    parent = await qOne('SELECT * FROM comments WHERE id=$1 AND board_id=$2', [req.body.parent_id, req.board.id]);
    if (!parent) throw new HttpError(404, 'parent_not_found');
    objectId = parent.object_id;
  }
  const parentId = parent ? parent.parent_id || parent.id : null; // threads are one level deep

  const mentions = findMentions(body, await listBoardMembers(req.board.id));
  const comment = { id: nanoid(), board_id: req.board.id, object_id: objectId, parent_id: parentId, user_id: req.user.id, body, created_at: now() };
  await q(`INSERT INTO comments (id, board_id, object_id, parent_id, user_id, body, mentions, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [comment.id, comment.board_id, objectId, parentId, req.user.id, body, JSON.stringify(mentions), comment.created_at]);

  await notify(comment, mentions, parentId, req);
  sendEvent(req.board.id, { type: 'comments' });
  res.json({ comment: { ...comment, mentions, user_name: req.user.name } });
}));

// "@Asha Rao can you check?" or "@asha@team.com can you check?"
export function findMentions(body, members) {
  const text = body.toLowerCase();
  const isMentioned = (name) => {
    let at = text.indexOf(`@${name}`);
    while (at !== -1) {
      const next = text[at + name.length + 1] || ' ';
      if (!/[\p{L}\p{N}_]/u.test(next)) return true; // so "@Sam" does not match "@Samantha"
      at = text.indexOf(`@${name}`, at + 1);
    }
    return false;
  };
  return members
    .filter((m) => isMentioned(m.email.toLowerCase()) || isMentioned(m.name.toLowerCase()))
    .map(({ id, name }) => ({ id, name }));
}

// Mentioned people get "mention", others in the same thread get "reply".
async function notify(comment, mentions, threadId, req) {
  const types = new Map();
  if (threadId) {
    const people = await qAll('SELECT DISTINCT user_id FROM comments WHERE (id=$1 OR parent_id=$1) AND author_name IS NULL', [threadId]);
    people.forEach((p) => types.set(p.user_id, 'reply'));
  }
  mentions.forEach((m) => types.set(m.id, 'mention'));
  types.delete(req.user.id); // never notify yourself

  const payload = JSON.stringify({
    comment_id: comment.id, object_id: comment.object_id,
    by: req.user.name, board_name: req.board.name, body: comment.body.slice(0, 200),
  });
  for (const [userId, type] of types) {
    await q('INSERT INTO notifications (id, user_id, board_id, type, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [nanoid(), userId, comment.board_id, type, payload, comment.created_at]);
  }
  if (types.size > 0) sendEvent(comment.board_id, { type: 'notifications' });
}

// Resolve or re-open a thread.
commentRoutes.patch('/boards/:boardId/comments/:commentId', requireUser, requireBoardRole('commenter'), route(async (req, res) => {
  const result = await q('UPDATE comments SET resolved_at=$1 WHERE id=$2 AND board_id=$3 AND parent_id IS NULL',
    [req.body.resolved ? now() : null, req.params.commentId, req.board.id]);
  if (result.rowCount === 0) throw new HttpError(404, 'comment_not_found');
  sendEvent(req.board.id, { type: 'comments' });
  res.json({ ok: true });
}));

// You can delete your own comments; a board owner can delete any.
commentRoutes.delete('/boards/:boardId/comments/:commentId', requireUser, requireBoardRole('commenter'), route(async (req, res) => {
  const comment = await qOne('SELECT user_id FROM comments WHERE id=$1 AND board_id=$2', [req.params.commentId, req.board.id]);
  if (!comment) throw new HttpError(404, 'comment_not_found');
  if (comment.user_id !== req.user.id && req.role !== 'owner') throw new HttpError(403, 'forbidden');
  await q('DELETE FROM comments WHERE id=$1', [req.params.commentId]);
  sendEvent(req.board.id, { type: 'comments' });
  res.json({ ok: true });
}));

// ---------- Notifications ----------

commentRoutes.get('/notifications', requireUser, route(async (req, res) => {
  const rows = await qAll('SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  res.json({ notifications: rows.map((row) => ({ ...row, payload: JSON.parse(row.payload) })) });
}));

commentRoutes.post('/notifications/read-all', requireUser, route(async (req, res) => {
  await q('UPDATE notifications SET read_at=$1 WHERE user_id=$2 AND read_at IS NULL', [now(), req.user.id]);
  res.json({ ok: true });
}));

commentRoutes.post('/notifications/:id/read', requireUser, route(async (req, res) => {
  await q('UPDATE notifications SET read_at=$1 WHERE id=$2 AND user_id=$3', [now(), req.params.id, req.user.id]);
  res.json({ ok: true });
}));
