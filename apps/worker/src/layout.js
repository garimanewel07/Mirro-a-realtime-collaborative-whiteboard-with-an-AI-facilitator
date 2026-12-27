import { boundsOf } from '@mirro/shared';

const GAP = 160;

// New AI content goes to the right of everything that is already there.
export function freeSpot(objects) {
  const bounds = boundsOf(objects);
  return bounds ? { x: Math.round(bounds.x + bounds.w + GAP), y: Math.round(bounds.y) } : { x: 100, y: 100 };
}

// Rough height of wrapped text, used to size cards before they are drawn.
export function textHeight(text, width, fontSize = 16) {
  const charsPerLine = Math.max(1, Math.floor(width / (fontSize * 0.52)));
  const lines = String(text).split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
  return Math.ceil(lines * fontSize * 1.35);
}

export const create = (object) => ({ type: 'create', object: { createdAt: new Date().toISOString(), ...object } });
export const update = (id, fields) => ({ type: 'update', id, fields });
