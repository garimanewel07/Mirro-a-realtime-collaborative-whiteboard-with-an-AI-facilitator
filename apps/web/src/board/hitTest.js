// "What is under the mouse?"
import { connectorEnds, contains, overlaps } from '@mirro/shared';

function distanceToLine(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const inside = (p, o, margin = 0) =>
  p.x >= o.x - margin && p.x <= o.x + o.w + margin && p.y >= o.y - margin && p.y <= o.y + o.h + margin;

function isHit(p, o, getObject, zoom) {
  const near = 8 / zoom;
  if (o.type === 'connector') {
    const { start, end } = connectorEnds(o, getObject);
    return distanceToLine(p, start, end) < near;
  }
  if (o.type === 'ellipse') {
    return ((p.x - o.x - o.w / 2) / (o.w / 2)) ** 2 + ((p.y - o.y - o.h / 2) / (o.h / 2)) ** 2 <= 1;
  }
  if (o.type === 'frame') {
    // Only the title bar and the border, so you can work freely inside a frame.
    if (!inside(p, o, near)) return false;
    const inner = { x: o.x + near, y: o.y + 44, w: o.w - near * 2, h: o.h - 44 - near };
    return !inside(p, inner);
  }
  return inside(p, o);
}

export function objectAt(p, objects, getObject, zoom) {
  for (let i = objects.length - 1; i >= 0; i--) { // topmost first
    if (isHit(p, objects[i], getObject, zoom)) return objects[i];
  }
  return null;
}

// Everything the selection rectangle touches (frames only when fully inside).
export function objectsIn(box, objects, getObject) {
  return objects.filter((o) => {
    if (o.type === 'frame') return contains(box, o);
    if (o.type === 'connector') {
      const { start, end } = connectorEnds(o, getObject);
      return [start, end].every((p) => inside(p, box));
    }
    return overlaps(box, o);
  });
}
