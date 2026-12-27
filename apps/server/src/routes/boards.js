import { Router } from 'express';
import { nanoid } from 'nanoid';
import { q, qAll } from '../db.js';
import { getUserByEmail, requireUser } from '../auth.js';
import { getBoardAccess, requireBoardRole, roleAtLeast, ROLES } from '../permissions.js';
import { dropBoard, sendEvent } from '../live-boards.js';
import { setBoardRole } from './workspaces.js';
import { HttpError, now, route } from './helpers.js';

export const boardRoutes = Router();

const SHARE_ROLES = ['viewer', 'commenter', 'editor'];

// Boards I was invited to (or joined by link) outside my own workspaces.
boardRoutes.get('/boards/shared', requireUser, route(async (req, res) => {
  const boards = await qAll(`
    SELECT b.id, b.name, b.updated_at, bm.role FROM boards b
    JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = $1
    WHERE NOT EXISTS (SELECT 1 FROM workspace_members wm
                      WHERE wm.workspace_id = b.workspace_id AND wm.user_id = $1)
    ORDER BY b.updated_at DESC`, [req.user.id]);
  res.json({ boards });
}));

boardRoutes.get('/boards/:boardId', requireUser, requireBoardRole('viewer'), (req, res) => {
  const { share_token, share_role, ...board } = req.board;
  board.role = req.role;
  // Only owners see the link: it may grant more than the reader has.
  if (req.role === 'owner') Object.assign(board, { share_token, share_role });
  res.json({ board });
});

boardRoutes.patch('/boards/:boardId', requireUser, requireBoardRole('editor'), route(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw new HttpError(400, 'missing_name');
  await q('UPDATE boards SET name=$1, updated_at=$2 WHERE id=$3', [name, now(), req.board.id]);
  sendEvent(req.board.id, { type: 'board' });
  res.json({ ok: true });
}));

boardRoutes.delete('/boards/:boardId', requireUser, requireBoardRole('owner'), route(async (req, res) => {
  await q('DELETE FROM boards WHERE id=$1', [req.board.id]);
  sendEvent(req.board.id, { type: 'roles' }); // everybody loses access, on every server
  dropBoard(req.board.id);
  res.json({ ok: true });
}));

// ---------- Share link ----------

// Creates the link or changes what it grants. { reset: true } makes a new one.
boardRoutes.post('/boards/:boardId/share-link', requireUser, requireBoardRole('owner'), route(async (req, res) => {
  const role = req.body.role || 'viewer';
  if (!SHARE_ROLES.includes(role)) throw new HttpError(400, 'bad_role');
  const keep = req.board.share_token && !req.body.reset;
  const token = keep ? req.board.share_token : nanoid(24);
  await q('UPDATE boards SET share_token=$1, share_role=$2 WHERE id=$3', [token, role, req.board.id]);
  res.json({ share_token: token, share_role: role, url: `/board/${req.board.id}?share=${token}` });
}));

boardRoutes.delete('/boards/:boardId/share-link', requireUser, requireBoardRole('owner'), route(async (req, res) => {
  await q('UPDATE boards SET share_token=NULL WHERE id=$1', [req.board.id]);
  res.json({ ok: true });
}));

boardRoutes.post('/boards/:boardId/join', requireUser, route(async (req, res) => {
  const { board, role } = await getBoardAccess(req.params.boardId, req.user.id);
  if (!board) throw new HttpError(404, 'board_not_found');
  if (!board.share_token || req.body.share_token !== board.share_token) throw new HttpError(403, 'invalid_share_link');
  // A link can raise somebody's role but never lower it.
  if (role && roleAtLeast(role, board.share_role)) return res.json({ role });
  await setBoardRole(board.id, req.user.id, board.share_role);
  sendEvent(board.id, { type: 'roles' });
  res.json({ role: board.share_role });
}));

// ---------- Members ----------

export function listBoardMembers(boardId) {
  return qAll(`
    SELECT u.id, u.name, u.email,
           CASE WHEN b.owner_id = u.id THEN 'owner' ELSE COALESCE(bm.role, wm.role) END AS role,
           bm.role IS NOT NULL AS direct
    FROM boards b
    JOIN users u ON TRUE
    LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = u.id
    LEFT JOIN workspace_members wm ON wm.workspace_id = b.workspace_id AND wm.user_id = u.id
    WHERE b.id = $1 AND (bm.role IS NOT NULL OR wm.role IS NOT NULL OR b.owner_id = u.id)
    ORDER BY u.name`, [boardId]);
}

boardRoutes.get('/boards/:boardId/members', requireUser, requireBoardRole('viewer'), route(async (req, res) => {
  res.json({ members: await listBoardMembers(req.board.id) });
}));

boardRoutes.post('/boards/:boardId/members', requireUser, requireBoardRole('owner'), route(async (req, res) => {
  const { email, role } = req.body;
  if (!email || !ROLES.includes(role)) throw new HttpError(400, 'email_and_valid_role_required');
  const user = await getUserByEmail(email);
  if (!user) throw new HttpError(404, 'user_not_found');
  if (user.id === req.board.owner_id) throw new HttpError(400, 'cannot_change_creator');
  await setBoardRole(req.board.id, user.id, role);
  sendEvent(req.board.id, { type: 'roles' });
  res.json({ ok: true });
}));

boardRoutes.delete('/boards/:boardId/members/:userId', requireUser, requireBoardRole('owner'), route(async (req, res) => {
  if (req.params.userId === req.board.owner_id) throw new HttpError(400, 'cannot_change_creator');
  await q('DELETE FROM board_members WHERE board_id=$1 AND user_id=$2', [req.board.id, req.params.userId]);
  sendEvent(req.board.id, { type: 'roles' });
  res.json({ ok: true });
}));
