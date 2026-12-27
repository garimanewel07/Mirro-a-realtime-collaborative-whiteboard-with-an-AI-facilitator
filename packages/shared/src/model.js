// The board data model. The browser AND the server use this same file, so
// there is only one definition of "what a board looks like" in the CRDT.
//
//   Y.Doc
//    └─ objects: Y.Map
//         └─ "<object id>": Y.Map { type, x, y, w, h, fill, ..., text: Y.Text }
//
// Every object is its own Y.Map, so if one person moves a note while another
// recolours it, both edits survive (different keys never conflict).
// The text is a Y.Text, so two people can even type in the same note.
import * as Y from 'yjs';

export const OBJECT_TYPES = ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame'];

export function getObjects(doc) {
  return doc.getMap('objects');
}

// The server writes one entry here in the same transaction as every AI edit
// or version restore. Browsers use it to recognise those edits and put them on
// their own undo stack (see apps/web/src/board/useBoard.js).
export function getSharedEdits(doc) {
  return doc.getMap('sharedEdits');
}

// Y.Map -> plain JavaScript object
export function readObject(id, value) {
  const fields = value instanceof Y.Map ? value.toJSON() : value;
  return { ...fields, id, text: fields.text ?? '' };
}

export function listObjects(doc) {
  const list = [];
  getObjects(doc).forEach((value, id) => list.push(readObject(id, value)));
  return list;
}

export function createObject(doc, object) {
  const { id, text, ...fields } = object;
  const map = new Y.Map();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) map.set(key, value);
  }
  map.set('text', new Y.Text(String(text ?? '')));
  getObjects(doc).set(id, map);
}

// Changes only the given fields. Returns false if the object does not exist.
export function updateObject(doc, id, fields) {
  const map = getObjects(doc).get(id);
  if (!map) return false;

  // Boards saved by an older version stored plain objects: upgrade on first edit.
  if (!(map instanceof Y.Map)) {
    createObject(doc, { ...map, ...fields, id });
    return true;
  }
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'id') continue;
    if (key === 'text') writeText(map, String(value ?? ''));
    else if (value === undefined || value === null) map.delete(key);
    else if (map.get(key) !== value) map.set(key, value);
  }
  return true;
}

export function deleteObject(doc, id) {
  const objects = getObjects(doc);
  if (!objects.has(id)) return false;
  objects.delete(id);
  return true;
}

// Only touch the characters that really changed. Replacing the whole string
// would wipe out what somebody else is typing at the same moment.
function writeText(map, next) {
  const text = map.get('text');
  if (!(text instanceof Y.Text)) {
    map.set('text', new Y.Text(next));
    return;
  }
  const old = text.toString();
  if (old === next) return;

  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (
    end < old.length - start &&
    end < next.length - start &&
    old[old.length - 1 - end] === next[next.length - 1 - end]
  ) end++;

  const removed = old.length - start - end;
  if (removed > 0) text.delete(start, removed);
  const added = next.slice(start, next.length - end);
  if (added) text.insert(start, added);
}
