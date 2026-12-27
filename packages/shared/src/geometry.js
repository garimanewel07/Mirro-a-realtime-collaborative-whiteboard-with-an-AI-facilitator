// Small geometry helpers. A "box" is anything with { x, y, w, h }.

export function centerOf(box) {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

export function contains(outer, inner) {
  return inner.x >= outer.x && inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

export function overlaps(a, b) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

// The smallest box around a list of boxes (connectors may have negative w/h).
export function boundsOf(boxes) {
  if (boxes.length === 0) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const b of boxes) {
    left = Math.min(left, b.x, b.x + b.w);
    top = Math.min(top, b.y, b.y + b.h);
    right = Math.max(right, b.x, b.x + b.w);
    bottom = Math.max(bottom, b.y, b.y + b.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

// Where the line from the middle of `box` towards `target` crosses its edge.
function edgePoint(box, target) {
  const c = centerOf(box);
  const dx = target.x - c.x;
  const dy = target.y - c.y;
  if (dx === 0 && dy === 0) return c;
  if (box.type === 'ellipse') {
    const t = 1 / Math.sqrt((dx / (box.w / 2)) ** 2 + (dy / (box.h / 2)) ** 2);
    return { x: c.x + dx * t, y: c.y + dy * t };
  }
  const t = Math.min(
    dx === 0 ? Infinity : box.w / 2 / Math.abs(dx),
    dy === 0 ? Infinity : box.h / 2 / Math.abs(dy),
  );
  return { x: c.x + dx * t, y: c.y + dy * t };
}

// Start and end of a connector. An end is either attached to an object
// (fromId / toId), in which case it follows that object, or a free point.
export function connectorEnds(connector, getObject) {
  const from = connector.fromId ? getObject(connector.fromId) : null;
  const to = connector.toId ? getObject(connector.toId) : null;
  let start = { x: connector.x, y: connector.y };
  let end = { x: connector.x + connector.w, y: connector.y + connector.h };
  const startAim = from ? centerOf(from) : start;
  const endAim = to ? centerOf(to) : end;
  if (from) start = edgePoint(from, endAim);
  if (to) end = edgePoint(to, startAim);
  return { start, end };
}

// Labels sit a little before the middle: arrows often cross exactly halfway.
export function labelPoint(start, end) {
  return { x: start.x + (end.x - start.x) * 0.4, y: start.y + (end.y - start.y) * 0.4 };
}
