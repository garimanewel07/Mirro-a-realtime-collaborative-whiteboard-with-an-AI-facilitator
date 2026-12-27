// Every permission check in the app goes through this file.
import { qOne } from './db.js';

export const ROLES = ['viewer', 'commenter', 'editor', 'owner'];

// roleAtLeast('editor', 'commenter') === true
export function roleAtLeast(role, needed) {
  return ROLES.indexOf(role) >= ROLES.indexOf(needed);
}

// Returns { board, role }. A role on the board itself wins over the role in
// the workspace, so an owner can restrict (or extend) access per board.
export async function getBoardAccess(boardId, userId) {
  const row = await qOne(`
    SELECT b.*, bm.role AS board_role, wm.role AS workspace_role
    FROM boards b
    LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = $2
    LEFT JOIN workspace_members wm ON wm.workspace_id = b.workspace_id AND wm.user_id = $2
    WHERE b.id = $1`, [boardId, userId]);
  if (!row) return { board: null, role: null };
  const { board_role, workspace_role, ...board } = row;
  const role = board.owner_id === userId ? 'owner' : board_role || workspace_role || null;
  return { board, role };
}

// Express middleware for routes with :boardId. Needs requireUser before it.
export function requireBoardRole(needed) {
  return async (req, res, next) => {
    try {
      const { board, role } = await getBoardAccess(req.params.boardId, req.user.id);
      if (!board) return res.status(404).json({ error: 'board_not_found' });
      if (!role || !roleAtLeast(role, needed)) {
        return res.status(403).json({ error: 'forbidden', needed, role });
      }
      req.board = board;
      req.role = role;
      next();
    } catch (err) {
      next(err);
    }
  };
}

// Same idea for routes with :workspaceId.
export function requireWorkspaceRole(needed) {
  return async (req, res, next) => {
    try {
      const member = await qOne(
        'SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2',
        [req.params.workspaceId, req.user.id]);
      if (!member || !roleAtLeast(member.role, needed)) {
        return res.status(403).json({ error: 'forbidden', needed, role: member?.role || null });
      }
      req.role = member.role;
      next();
    } catch (err) {
      next(err);
    }
  };
}
