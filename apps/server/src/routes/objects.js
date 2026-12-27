// REST access to the objects on a board (also used by the automated tests).
// Everything goes through editBoard(), i.e. the same CRDT as the canvas.
import { promisify } from 'util';
import zlib from 'zlib';
import { Router } from 'express';
import * as Y from 'yjs';
import { nanoid } from 'nanoid';
import { createObject, DEFAULTS, deleteObject, getObjects, listObjects, OBJECT_TYPES, readObject, updateObject } from '@mirro/shared';
import { requireUser } from '../auth.js';
import { requireBoardRole } from '../permissions.js';
import { editBoard, openBoard } from '../live-boards.js';
import { HttpError, now, route } from './helpers.js';

export const objectRoutes = Router();
const gzip = promisify(zlib.gzip);

function checkFields(fields) {
  if (fields.type !== undefined && !OBJECT_TYPES.includes(fields.type)) throw new HttpError(400, 'bad_type');
  for (const key of ['x', 'y', 'w', 'h']) {
    if (fields[key] !== undefined && !Number.isFinite(fields[key])) throw new HttpError(400, `${key}_must_be_a_number`);
  }
  if (fields.text !== undefined && typeof fields.text !== 'string') throw new HttpError(400, 'text_must_be_a_string');
}

objectRoutes.get('/boards/:boardId/objects', requireUser, requireBoardRole('viewer'), route(async (req, res) => {
  const board = await openBoard(req.board.id);
  res.json({ objects: listObjects(board.doc) });
}));

// The whole board as one compressed CRDT update: the fast way to open it.
objectRoutes.get('/boards/:boardId/state', requireUser, requireBoardRole('viewer'), route(async (req, res) => {
  const { doc } = await openBoard(req.board.id);
  res.set({ 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' });
  res.send(await gzip(Y.encodeStateAsUpdate(doc)));
}));

objectRoutes.get('/boards/:boardId/objects/:id', requireUser, requireBoardRole('viewer'), route(async (req, res) => {
  const board = await openBoard(req.board.id);
  const value = getObjects(board.doc).get(req.params.id);
  if (!value) throw new HttpError(404, 'object_not_found');
  res.json({ object: readObject(req.params.id, value) });
}));

objectRoutes.post('/boards/:boardId/objects', requireUser, requireBoardRole('editor'), route(async (req, res) => {
  if (!req.body.type) throw new HttpError(400, 'missing_type');
  checkFields(req.body);
  const object = {
    x: 0, y: 0, text: '',
    ...DEFAULTS[req.body.type],
    ...req.body,
    id: nanoid(),
    createdBy: req.user.id,
    createdAt: now(),
  };
  await editBoard(req.board.id, (doc) => createObject(doc, object));
  res.json({ id: object.id });
}));

objectRoutes.patch('/boards/:boardId/objects/:id', requireUser, requireBoardRole('editor'), route(async (req, res) => {
  checkFields(req.body);
  const object = await editBoard(req.board.id, (doc) =>
    updateObject(doc, req.params.id, req.body) && readObject(req.params.id, getObjects(doc).get(req.params.id)));
  if (!object) throw new HttpError(404, 'object_not_found');
  res.json({ id: object.id, object });
}));

objectRoutes.delete('/boards/:boardId/objects/:id', requireUser, requireBoardRole('editor'), route(async (req, res) => {
  if (!(await editBoard(req.board.id, (doc) => deleteObject(doc, req.params.id)))) {
    throw new HttpError(404, 'object_not_found');
  }
  res.json({ ok: true });
}));
