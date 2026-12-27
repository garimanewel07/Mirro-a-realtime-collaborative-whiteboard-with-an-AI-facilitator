import { boundsOf } from '@mirro/shared';
import { newObject } from './newObject.js';

const frame = (x, y, w, h, text, stroke) => newObject('frame', { x, y, w, h, text, stroke });
const sticky = (x, y, text, fill, stroke) => newObject('sticky', { x, y, text, fill, stroke });

function retro() {
  const columns = [
    ['What went well', '#22C55E', '#DCFCE7', ['Something we should keep doing', 'A win from this sprint']],
    ['What could be better', '#EC4899', '#FBCFE8', ['Something that slowed us down', 'A surprise we want to avoid']],
    ['Action items', '#3B82F6', '#DBEAFE', ['One change to try next sprint, with an owner']],
  ];
  return columns.flatMap(([title, stroke, fill, notes], c) => [
    frame(c * 460, 0, 430, 560, title, stroke),
    ...notes.map((text, i) => sticky(c * 460 + 24 + (i % 2) * 202, 64, text, fill, stroke)),
  ]);
}

function userJourney() {
  const stages = ['Discover', 'Sign up', 'First use', 'Regular use', 'Recommend'];
  const rows = [
    ['What the user does', '#DBEAFE', '#3B82F6'],
    ['How they feel', '#FEF08A', '#EAB308'],
    ['Problems and ideas', '#FBCFE8', '#EC4899'],
  ];
  const headers = stages.map((text, c) => newObject('rect', { x: 200 + c * 220, y: 64, w: 190, h: 60, text }));
  const arrows = headers.slice(1).map((next, i) => newObject('connector', { x: headers[i].x, y: 94, w: 220, h: 0, fromId: headers[i].id, toId: next.id }));
  return [
    frame(0, 0, 1320, 660, 'User journey', '#8B5CF6'),
    ...headers, ...arrows,
    ...rows.flatMap(([label, fill, stroke], r) => [
      newObject('text', { x: 20, y: 200 + r * 165, w: 160, h: 60, text: label }),
      ...stages.map((_, c) => sticky(205 + c * 220, 150 + r * 165, '', fill, stroke)),
    ]),
  ];
}

export const TEMPLATES = [
  { id: 'retro', name: 'Sprint retro', build: retro },
  { id: 'journey', name: 'User journey', build: userJourney },
];

// Builds a template to the right of the existing content.
export function buildTemplate(id, existing) {
  const items = TEMPLATES.find((t) => t.id === id).build();
  const bounds = boundsOf(existing);
  const dx = bounds ? bounds.x + bounds.w + 120 : 0;
  const dy = bounds ? bounds.y : 0;
  items.forEach((o) => { o.x += dx; o.y += dy; });
  return items;
}
