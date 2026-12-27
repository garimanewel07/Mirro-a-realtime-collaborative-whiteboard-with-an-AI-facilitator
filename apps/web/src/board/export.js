import { boundsOf, connectorEnds, labelPoint } from '@mirro/shared';
import { CONNECTOR_FONT, drawObject, layoutText } from './draw.js';

const PADDING = 40;
const MAX_SIDE = 8000; // browsers refuse bigger canvases

function exportArea(objects) {
  const b = boundsOf(objects);
  return { x: b.x - PADDING, y: b.y - PADDING, w: b.w + PADDING * 2, h: b.h + PADDING * 2 };
}

function toCanvas(objects) {
  const area = exportArea(objects);
  const scale = Math.min(2, MAX_SIDE / Math.max(area.w, area.h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(area.w * scale);
  canvas.height = Math.ceil(area.h * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(-area.x, -area.y);
  const byId = new Map(objects.map((o) => [o.id, o]));
  objects.forEach((o) => drawObject(ctx, o, (id) => byId.get(id)));
  return { canvas, area };
}

const escape = (text) => String(text).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

export function toSVG(objects) {
  const area = exportArea(objects);
  const byId = new Map(objects.map((o) => [o.id, o]));
  const text = (line, x, y, size, anchor, weight = 500) =>
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" dominant-baseline="central" fill="#1e293b">${escape(line)}</text>`;

  const shapes = objects.map((o) => {
    const paint = `fill="${escape(o.fill)}" stroke="${o.type === 'sticky' ? 'none' : escape(o.stroke)}" stroke-width="2"`;
    if (o.type === 'connector') {
      const { start, end } = connectorEnds(o, (id) => byId.get(id));
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      const tip = [[0, 0], [13, 0.45], [13, -0.45]].map(([l, t]) => `${end.x - l * Math.cos(angle + t)},${end.y - l * Math.sin(angle + t)}`);
      return `<line x1="${start.x}" y1="${start.y}" x2="${end.x}" y2="${end.y}" stroke="${escape(o.stroke)}" stroke-width="2"/>`
        + `<polygon points="${tip.join(' ')}" fill="${escape(o.stroke)}"/>`
        + (o.text ? text(o.text, labelPoint(start, end).x, labelPoint(start, end).y, CONNECTOR_FONT, 'middle') : '');
    }
    let shape = '';
    if (o.type === 'ellipse') shape = `<ellipse cx="${o.x + o.w / 2}" cy="${o.y + o.h / 2}" rx="${o.w / 2}" ry="${o.h / 2}" ${paint}/>`;
    else if (o.type !== 'text') shape = `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="${{ sticky: 3, rect: 10, frame: 14 }[o.type] || 0}" ${paint}/>`;
    const t = layoutText(o);
    const lines = o.text ? t.lines.map((line, i) =>
      text(line, t.x, t.y + (i + 0.5) * t.lineHeight, t.size, t.align === 'center' ? 'middle' : 'start', o.type === 'frame' ? 700 : 500)) : [];
    return shape + lines.join('');
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${area.w}" height="${area.h}" viewBox="${area.x} ${area.y} ${area.w} ${area.h}" font-family="DM Sans, system-ui, sans-serif">`
    + `<rect x="${area.x}" y="${area.y}" width="${area.w}" height="${area.h}" fill="#ffffff"/>${shapes.join('')}</svg>`;
}

function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

export async function exportBoard(format, objects, name) {
  if (format === 'svg') return download(new Blob([toSVG(objects)], { type: 'image/svg+xml' }), `${name}.svg`);
  const { canvas, area } = toCanvas(objects);
  if (format === 'png') {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return download(blob, `${name}.png`);
  }
  const { jsPDF } = await import('jspdf'); // big library: only loaded when needed
  const pdf = new jsPDF({ unit: 'pt', format: [area.w, area.h], orientation: area.w > area.h ? 'landscape' : 'portrait' });
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, area.w, area.h);
  download(pdf.output('blob'), `${name}.pdf`);
}
