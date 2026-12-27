// Test hook for the automated evaluation. Only mounted when EVAL_MODE=1.
import { Router } from 'express';
import { nanoid } from 'nanoid';
import { q } from '../db.js';
import { createUser, hashPassword, signToken } from '../auth.js';
import { createWorkspace } from './auth.js';
import { createBoard, setBoardRole } from './workspaces.js';
import { route } from './helpers.js';

export const evalRoutes = Router();

evalRoutes.post('/eval/session', route(async (_req, res) => {
  const tag = nanoid(8).toLowerCase();
  const passwordHash = await hashPassword(nanoid()); // these users sign in by token only
  const makeUser = (role) => createUser({ email: `${role}-${tag}@eval.mirro.test`, name: `Eval ${role}`, passwordHash });
  const [owner, editor, commenter, viewer] = await Promise.all(['owner', 'editor', 'commenter', 'viewer'].map(makeUser));

  const workspace = await createWorkspace(`Eval ${tag}`, owner.id);
  const board = await createBoard(workspace.id, `Eval board ${tag}`, owner.id);
  for (const [user, role] of [[editor, 'editor'], [commenter, 'commenter'], [viewer, 'viewer']]) {
    await setBoardRole(board.id, user.id, role);
    await q('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,$3)', [workspace.id, user.id, role]);
  }
  res.json({
    board_id: board.id,
    owner_token: signToken(owner),
    editor_token: signToken(editor),
    commenter_token: signToken(commenter),
    viewer_token: signToken(viewer),
  });
}));
