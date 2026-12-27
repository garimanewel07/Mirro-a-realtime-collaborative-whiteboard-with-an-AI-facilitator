// Selected sticky notes -> labelled themes. Each theme becomes a frame and the
// existing notes are moved into it (they stay the same objects).
import { PALETTE } from '@mirro/shared';
import { integer, list, object, string, think } from '../llm.js';
import { create, freeSpot, update } from '../layout.js';

const PAD = 24;
const TITLE = 56;

export async function cluster({ objects, selectedIds, jobId, progress }) {
  const allNotes = objects.filter((o) => o.type === 'sticky' && o.text.trim());
  const selected = allNotes.filter((o) => selectedIds.includes(o.id));
  const notes = selectedIds.length > 0 ? selected : allNotes;
  if (notes.length < 2) throw new Error('Select at least two sticky notes with text');

  await progress(30);
  const { answer, engine } = await think({
    prompt: `Group these sticky notes into 2 to 7 themes by meaning (fewer when there are few notes).
Give each theme a specific label of 1 to 4 words. Put every note number in exactly one theme.

${notes.map((n, i) => `${i}: ${JSON.stringify(n.text)}`).join('\n')}`,
    schema: object({ themes: list(object({ label: string, notes: list(integer) })) }),
    builtIn: () => ({ themes: groupByKeywords(notes.map((n) => n.text)) }),
  });
  await progress(75);

  const themes = everyNoteOnce(answer.themes, notes.length);
  const { ops, focus } = layoutThemes(themes, notes, objects, jobId);
  return {
    engine, ops, focus,
    message: `Grouped ${notes.length} notes into ${themes.length} themes: ${themes.map((t) => t.label).join(', ')}`,
  };
}

// Never trust a model to be complete: drop repeats and add forgotten notes.
export function everyNoteOnce(themes, count) {
  const seen = new Set();
  const clean = themes.map(({ label, notes }) => ({
    label,
    notes: notes.filter((n) => n >= 0 && n < count && !seen.has(n) && seen.add(n)),
  }));
  const forgotten = [...Array(count).keys()].filter((n) => !seen.has(n));
  if (forgotten.length > 0) clean.push({ label: 'Other', notes: forgotten });
  return clean.filter((theme) => theme.notes.length > 0);
}

function layoutThemes(themes, notes, objects, jobId) {
  const cellW = Math.max(...notes.map((n) => n.w)) + 16;
  const cellH = Math.max(...notes.map((n) => n.h)) + 16;
  const spot = freeSpot(objects);
  const framesPerRow = Math.ceil(Math.sqrt(themes.length));
  const ops = [];
  let x = spot.x, y = spot.y, rowHeight = 0, right = 0;

  themes.forEach((theme, i) => {
    if (i > 0 && i % framesPerRow === 0) { x = spot.x; y += rowHeight + 40; rowHeight = 0; }
    const cols = Math.min(4, Math.ceil(Math.sqrt(theme.notes.length)));
    const rows = Math.ceil(theme.notes.length / cols);
    const w = Math.max(260, cols * cellW - 16 + PAD * 2);
    const h = TITLE + rows * cellH - 16 + PAD;
    const color = PALETTE[i % (PALETTE.length - 1)];
    ops.push(create({ id: `${jobId}-theme-${i}`, type: 'frame', x, y, w, h, text: `${theme.label} (${theme.notes.length})`, fill: '#F8FAFC', stroke: color.stroke }));
    theme.notes.forEach((n, j) => {
      ops.push(update(notes[n].id, {
        x: x + PAD + (j % cols) * cellW,
        y: y + TITLE + Math.floor(j / cols) * cellH,
        fill: color.fill, stroke: color.stroke,
      }));
    });
    x += w + 40;
    right = Math.max(right, x - 40);
    rowHeight = Math.max(rowHeight, h);
  });
  return { ops, focus: { x: spot.x, y: spot.y, w: right - spot.x, h: y + rowHeight - spot.y } };
}

// ---------- Built-in rules (used when no AI model is available) ----------

const TOPICS = [
  ['Bugs and issues', 'bug bugs crash crashes error errors broken fail fails failing failed flaky issue issues'],
  ['Performance', 'slow slower speed performance latency fast faster load loading timeout memory'],
  ['Process and meetings', 'meeting meetings standup standups process sprint planning retro review reviews deadline deadlines estimate estimates scope'],
  ['Design and UX', 'design ux ui layout onboarding screen navigation button colour color user users flow mobile'],
  ['Infrastructure', 'deploy deploys deployment ci cd pipeline server servers database infra cloud docker monitoring alerts'],
  ['Testing and quality', 'test tests testing qa coverage quality regression'],
  ['Team and communication', 'team teamwork communication collaboration support help helped morale hiring feedback docs documentation'],
  ['Wins', 'great good love loved nice win wins awesome shipped launched success happy'],
  ['Ideas', 'idea ideas maybe explore try could experiment'],
];

export function groupByKeywords(texts) {
  const groups = new Map();
  texts.forEach((text, index) => {
    const words = new Set(text.toLowerCase().match(/[a-z]+/g) || []);
    let best = 'General', bestScore = 0;
    for (const [label, keywords] of TOPICS) {
      const score = keywords.split(' ').filter((k) => words.has(k)).length;
      if (score > bestScore) { best = label; bestScore = score; }
    }
    groups.set(best, [...(groups.get(best) || []), index]);
  });
  return [...groups].map(([label, notes]) => ({ label, notes }));
}
