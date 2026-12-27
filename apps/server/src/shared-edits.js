// Edits made by the server on behalf of the team: AI results and restores.
//
// They are normal CRDT transactions, plus one extra entry in the "sharedEdits"
// map. When a browser receives a transaction with that entry it adds it to its
// own undo stack, which is why Ctrl+Z works on an AI edit for EVERYONE.
import * as Y from 'yjs';
import { createObject, deleteObject, getObjects, getSharedEdits, listObjects, readObject, updateObject } from '@mirro/shared';
import { editBoard } from './live-boards.js';

export function applySharedEdit(boardId, editId, change) {
  return editBoard(boardId, (doc) => {
    const result = change(doc);
    getSharedEdits(doc).set(editId, Date.now());
    return result;
  });
}

// Applies the worker's operations and returns what is needed to undo them.
//   op = { type: 'create', object } | { type: 'update', id, fields }
export function applyOps(boardId, editId, ops) {
  return applySharedEdit(boardId, editId, (doc) => {
    const undo = [];
    for (const op of ops) {
      if (op.type === 'create') {
        createObject(doc, op.object);
        undo.push({ created: op.object });
      }
      if (op.type === 'update') {
        const value = getObjects(doc).get(op.id);
        if (!value) continue; // somebody deleted it while the AI was thinking
        const current = readObject(op.id, value);
        const before = {};
        for (const key of Object.keys(op.fields)) before[key] = current[key] ?? null;
        updateObject(doc, op.id, op.fields);
        undo.push({ id: op.id, before, after: op.fields });
      }
    }
    return undo;
  });
}

// Undo (or redo) an AI edit from the server. Only fields that still have the
// value the AI wrote are changed back, so later work by people is kept.
export function toggleOps(boardId, editId, undoData, direction) {
  return applySharedEdit(boardId, editId, (doc) => {
    for (const item of undoData) {
      if (item.created) {
        if (direction === 'undo') deleteObject(doc, item.created.id);
        else if (!getObjects(doc).has(item.created.id)) createObject(doc, item.created);
        continue;
      }
      const value = getObjects(doc).get(item.id);
      if (!value) continue;
      const current = readObject(item.id, value);
      const [from, to] = direction === 'undo' ? [item.after, item.before] : [item.before, item.after];
      const changes = {};
      for (const key of Object.keys(to)) {
        if ((current[key] ?? null) === from[key]) changes[key] = to[key];
      }
      updateObject(doc, item.id, changes);
    }
  });
}

// Makes the board look like `snapshot` again. It is a forward edit (delete,
// create, change what differs) - history is never rewritten, so people who are
// offline can still merge their work afterwards.
export function restoreSnapshot(boardId, editId, snapshot) {
  const old = new Y.Doc();
  Y.applyUpdate(old, snapshot);
  const wanted = new Map(listObjects(old).map((object) => [object.id, object]));
  old.destroy();

  return applySharedEdit(boardId, editId, (doc) => {
    for (const current of listObjects(doc)) {
      const target = wanted.get(current.id);
      if (!target) { deleteObject(doc, current.id); continue; }
      const changes = { ...target };
      for (const key of Object.keys(current)) if (!(key in target)) changes[key] = null;
      updateObject(doc, current.id, changes);
      wanted.delete(current.id);
    }
    for (const object of wanted.values()) createObject(doc, object);
  });
}
