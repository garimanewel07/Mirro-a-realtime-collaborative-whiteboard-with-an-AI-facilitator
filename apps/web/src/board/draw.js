// Draws board objects on a canvas. Used by the live board and by PNG/PDF export.
import { connectorEnds, labelPoint } from '@mirro/shared';

const FONT = '"DM Sans", system-ui, sans-serif';
const INK = '#1e293b';

// ---------- Text ----------

// Measuring text is slow, so each word is measured once at 100px and scaled.
const measureContext = document.createElement('canvas').getContext('2d');
let wordWidths = new Map();
let layouts = new WeakMap(); // object -> finished text layout
export function forgetTextSizes() { wordWidths = new Map(); layouts = new WeakMap(); }

function widthOf(word, size) {
  let width = wordWidths.get(word);
  if (width === undefined) {
    measureContext.font = `500 100px ${FONT}`;
    width = measureContext.measureText(word).width / 100;
    if (wordWidths.size > 20_000) wordWidths.clear();
    wordWidths.set(word, width);
  }
  return width * size;
}

function wrap(text, maxWidth, size) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (let word of paragraph.split(' ')) {
      while (word.length > 1 && widthOf(word, size) > maxWidth) { // break very long words
        if (line) { lines.push(line); line = ''; }
        let cut = word.length - 1;
        while (cut > 1 && widthOf(word.slice(0, cut), size) > maxWidth) cut--;
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const longer = line ? `${line} ${word}` : word;
      if (line && widthOf(longer, size) > maxWidth) { lines.push(line); line = word; }
      else line = longer;
    }
    lines.push(line);
  }
  return lines;
}

const LINE_HEIGHT = 1.35;

// Where the text goes and how big it is: { lines, size, x, y, align, lineHeight }.
// Notes and shapes shrink their text until it fits.
export function layoutText(o) {
  const cached = layouts.get(o);
  if (cached) return cached;

  let box = { x: o.x + 14, y: o.y + 12, w: o.w - 28, h: o.h - 24 };
  let sizes = [18, 16, 14, 12, 10, 8];
  let align = 'center';
  if (o.type === 'ellipse') box = { x: o.x + o.w * 0.15, y: o.y + o.h * 0.15, w: o.w * 0.7, h: o.h * 0.7 };
  if (o.type === 'text') { box = { x: o.x + 4, y: o.y + 4, w: o.w - 8, h: Infinity }; sizes = [16]; align = 'left'; }
  if (o.type === 'frame') { box = { x: o.x + 16, y: o.y + 14, w: o.w - 32, h: Infinity }; sizes = [18]; align = 'left'; }
  if (o.type === 'sticky') align = 'left';

  let size, lines;
  for (size of sizes) {
    lines = wrap(o.text, Math.max(10, box.w), size);
    if (lines.length * size * LINE_HEIGHT <= box.h) break;
  }
  const lineHeight = size * LINE_HEIGHT;
  const maxLines = Math.max(1, Math.floor(box.h / lineHeight));
  if (lines.length > maxLines) lines = [...lines.slice(0, maxLines - 1), `${lines[maxLines - 1]}…`];

  const middle = o.type === 'rect' || o.type === 'ellipse';
  const layout = {
    lines, size, align, lineHeight,
    x: align === 'center' ? box.x + box.w / 2 : box.x,
    y: middle ? box.y + (box.h - lines.length * lineHeight) / 2 : box.y,
  };
  layouts.set(o, layout);
  return layout;
}

function drawText(ctx, o) {
  const { lines, size, align, lineHeight, x, y } = layoutText(o);
  ctx.font = `${o.type === 'frame' ? 700 : 500} ${size}px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => { if (line) ctx.fillText(line, x, y + (i + 0.5) * lineHeight); });
}

// ---------- Shapes ----------

const radius = (o) => ({ sticky: 3, rect: 10, frame: 14 }[o.type] || 0);

// options: { zoom, hideText }
export function drawObject(ctx, o, getObject, { zoom = 1, hideText = false } = {}) {
  if (o.type === 'connector') return drawConnector(ctx, o, getObject, zoom);

  if (o.type === 'sticky' && zoom > 0.3) { // a cheap shadow (ctx.shadowBlur is very slow)
    ctx.fillStyle = 'rgba(15,23,42,0.10)';
    ctx.fillRect(o.x + 2, o.y + 5, o.w, o.h);
  }
  if (o.type !== 'text') {
    ctx.beginPath();
    if (o.type === 'ellipse') ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, Math.abs(o.w / 2), Math.abs(o.h / 2), 0, 0, Math.PI * 2);
    else if (zoom < 0.3) ctx.rect(o.x, o.y, o.w, o.h);
    else ctx.roundRect(o.x, o.y, o.w, o.h, radius(o));
    ctx.fillStyle = o.fill;
    ctx.fill();
    if (o.type !== 'sticky') {
      ctx.strokeStyle = o.stroke;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  const readable = 16 * zoom > 3; // when zoomed far out, text is only noise
  if (o.text && readable && !hideText) drawText(ctx, o);
}

export const CONNECTOR_FONT = 13;

function drawConnector(ctx, o, getObject, zoom) {
  const { start, end } = connectorEnds(o, getObject);
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  ctx.strokeStyle = ctx.fillStyle = o.stroke;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x - Math.cos(angle) * 8, end.y - Math.sin(angle) * 8);
  ctx.stroke();
  ctx.beginPath();
  for (const [length, turn] of [[0, 0], [13, 0.45], [13, -0.45]]) {
    ctx.lineTo(end.x - length * Math.cos(angle + turn), end.y - length * Math.sin(angle + turn));
  }
  ctx.fill();

  if (o.text && CONNECTOR_FONT * zoom > 3) {
    const { x, y } = labelPoint(start, end);
    const width = widthOf(o.text, CONNECTOR_FONT) + 10;
    ctx.fillStyle = 'rgba(248,250,252,0.94)';
    ctx.fillRect(x - width / 2, y - 10, width, 20);
    ctx.font = `500 ${CONNECTOR_FONT}px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(o.text, x, y);
  }
}

// ---------- Things on top of the objects ----------

export function drawOutline(ctx, box, color, zoom, margin = 4) {
  const m = margin / zoom;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 / zoom;
  ctx.strokeRect(box.x - m, box.y - m, box.w + m * 2, box.h + m * 2);
}

export function drawHandle(ctx, point, zoom) {
  ctx.beginPath();
  ctx.arc(point.x, point.y, 5 / zoom, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#4f46e5';
  ctx.lineWidth = 2 / zoom;
  ctx.stroke();
}

function drawTag(ctx, x, y, text, color) {
  ctx.font = `600 12px ${FONT}`;
  const width = ctx.measureText(text).width + 12;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, width, 20, 5);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 6, y + 10.5);
}

// x and y are screen pixels, so cursors keep their size while zooming.
export function drawCursor(ctx, x, y, { name, color }) {
  ctx.beginPath();
  for (const [dx, dy] of [[0, 0], [0, 17], [4.5, 13], [12, 12.5]]) ctx.lineTo(x + dx, y + dy);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  drawTag(ctx, x + 12, y + 16, name, color);
}

export function drawCommentBadge(ctx, x, y, count) {
  drawTag(ctx, x - 14, y - 10, `💬 ${count}`, '#4f46e5');
}
