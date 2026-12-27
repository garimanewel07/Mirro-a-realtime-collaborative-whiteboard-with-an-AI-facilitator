import { Router } from 'express';
import { nanoid } from 'nanoid';
import { q, qAll, qOne } from '../db.js';
import { getUserByEmail, requireUser } from '../auth.js';
import { requireWorkspaceRole, ROLES } from '../permissions.js';
import { sendEvent } from '../live-boards.js';
import { createWorkspace } from './auth.js';
import { HttpError, now, route } from './helpers.js';

export const workspaceRoutes = Router();

workspaceRoutes.get('/workspaces', requireUser, route(async (req, res) => {
  const workspaces = await qAll(`
    SELECT w.*, m.role AS my_role FROM workspaces w
    JOIN workspace_members m ON m.workspace_id = w.id
    WHERE m.user_id = $1 ORDER BY w.created_at`, [req.user.id]);
  res.json({ workspaces });
}));

workspaceRoutes.post('/workspaces', requireUser, route(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw new HttpError(400, 'missing_name');
  res.json({ workspace: await createWorkspace(name, req.user.id) });
}));

// ---------- Members ----------

workspaceRoutes.get('/workspaces/:workspaceId/members', requireUser, requireWorkspaceRole('viewer'), route(async (req, res) => {
  const members = await qAll(`
    SELECT u.id, u.email, u.name, m.role FROM workspace_members m
    JOIN users u ON u.id = m.user_id WHERE m.workspace_id = $1 ORDER BY u.name`, [req.params.workspaceId]);
  res.json({ members });
}));

// Adds somebody, or changes their role if they are already a member.
workspaceRoutes.post('/workspaces/:workspaceId/members', requireUser, requireWorkspaceRole('owner'), route(async (req, res) => {
  const { email, role } = req.body;
  if (!email || !ROLES.includes(role)) throw new HttpError(400, 'email_and_valid_role_required');
  const user = await getUserByEmail(email);
  if (!user) throw new HttpError(404, 'user_not_found');
  await assertNotCreator(req.params.workspaceId, user.id);
  await q(`
    INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,$3)
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [req.params.workspaceId, user.id, role]);
  await announceRoleChange(req.params.workspaceId);
  res.json({ ok: true });
}));

workspaceRoutes.delete('/workspaces/:workspaceId/members/:userId', requireUser, requireWorkspaceRole('owner'), route(async (req, res) => {
  await assertNotCreator(req.params.workspaceId, req.params.userId);
  await q('DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [req.params.workspaceId, req.params.userId]);
  await announceRoleChange(req.params.workspaceId);
  res.json({ ok: true });
}));

// The creator always stays owner, so a workspace can never be locked out.
async function assertNotCreator(workspaceId, userId) {
  const workspace = await qOne('SELECT owner_id FROM workspaces WHERE id=$1', [workspaceId]);
  if (workspace.owner_id === userId) throw new HttpError(400, 'cannot_change_creator');
}

async function announceRoleChange(workspaceId) {
  const boards = await qAll('SELECT id FROM boards WHERE workspace_id=$1', [workspaceId]);
  boards.forEach((board) => sendEvent(board.id, { type: 'roles' }));
}

// ---------- Boards in a workspace ----------

workspaceRoutes.get('/workspaces/:workspaceId/boards', requireUser, requireWorkspaceRole('viewer'), route(async (req, res) => {
  const boards = await qAll(`
    SELECT id, name, workspace_id, owner_id, created_at, updated_at
    FROM boards WHERE workspace_id=$1 ORDER BY updated_at DESC`, [req.params.workspaceId]);
  res.json({ boards });
}));

workspaceRoutes.post('/workspaces/:workspaceId/boards', requireUser, requireWorkspaceRole('editor'), route(async (req, res) => {
  const name = String(req.body.name || '').trim() || 'Untitled board';
  res.json({ board: await createBoard(req.params.workspaceId, name, req.user.id) });
}));

export async function createBoard(workspaceId, name, ownerId) {
  const board = { id: nanoid(), name, workspace_id: workspaceId };
  await q(`INSERT INTO boards (id, workspace_id, name, owner_id, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$5)`,
    [board.id, workspaceId, name, ownerId, now()]);
  await setBoardRole(board.id, ownerId, 'owner');
  return board;
}

export function setBoardRole(boardId, userId, role) {
  return q(`
    INSERT INTO board_members (board_id, user_id, role) VALUES ($1,$2,$3)
    ON CONFLICT (board_id, user_id) DO UPDATE SET role = EXCLUDED.role`, [boardId, userId, role]);
}
