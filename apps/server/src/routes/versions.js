import { Router } from 'express';
import { nanoid } from 'nanoid';
import * as Y from 'yjs';
import { qAll, qOne } from '../db.js';
import { requireUser } from '../auth.js';
import { requireBoardRole } from '../permissions.js';
import { saveVersion } from '../board-store.js';
import { openBoard, sendEvent } from '../live-boards.js';
import { restoreSnapshot } from '../shared-edits.js';
import { HttpError, route } from './helpers.js';

export const versionRoutes = Router();

versionRoutes.get('/boards/:boardId/versions', requireUser, requireBoardRole('viewer'), route(async (req, res) => {
  const versions = await qAll(`
    SELECT v.id, v.name, v.created_at, u.name AS author FROM board_versions v
    LEFT JOIN users u ON u.id = v.created_by
    WHERE v.board_id=$1 ORDER BY v.created_at DESC LIMIT 100`, [req.board.id]);
  res.json({ versions });
}));

async function saveCurrentState(req, name) {
  const { doc } = await openBoard(req.board.id);
  return saveVersion({ boardId: req.board.id, name, snapshot: Y.encodeStateAsUpdate(doc), userId: req.user.id });
}

versionRoutes.post('/boards/:boardId/versions', requireUser, requireBoardRole('editor'), route(async (req, res) => {
  const version = await saveCurrentState(req, String(req.body.name || '').trim() || 'Saved version');
  sendEvent(req.board.id, { type: 'versions' });
  res.json({ version });
}));

versionRoutes.post('/boards/:boardId/versions/:versionId/restore', requireUser, requireBoardRole('editor'), route(async (req, res) => {
  const version = await qOne('SELECT * FROM board_versions WHERE id=$1 AND board_id=$2', [req.params.versionId, req.board.id]);
  if (!version) throw new HttpError(404, 'version_not_found');
  await saveCurrentState(req, `Before restoring "${version.name}"`); // nothing is ever lost
  await restoreSnapshot(req.board.id, `restore-${nanoid()}`, version.snapshot);
  sendEvent(req.board.id, { type: 'versions' });
  res.json({ ok: true, restored_from: version.id });
}));
