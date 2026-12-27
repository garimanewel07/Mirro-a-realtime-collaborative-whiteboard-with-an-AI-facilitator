// Whole board -> a summary card plus one sticky note per action item.
import { list, nullable, object, string, think } from '../llm.js';
import { create, freeSpot, textHeight } from '../layout.js';

export async function summary({ objects, jobId, progress }) {
  const items = objects.filter((o) => o.type !== 'connector' && o.text.trim());
  if (items.length === 0) throw new Error('There is no text on this board to summarise yet');

  await progress(30);
  const { answer, engine } = await think({
    prompt: `Summarise this whiteboard for somebody who missed the session.
- summary: 2 to 4 sentences with the main conclusions.
- keyPoints: 3 to 6 short points.
- actionItems: concrete next steps starting with a verb. Set owner only when the board names a person, else null.

Board content (position matters: a frame's title describes the notes near it):
${items.map((o) => `[${o.type} at ${Math.round(o.x)},${Math.round(o.y)}] ${JSON.stringify(o.text)}`).join('\n')}`,
    schema: object({
      summary: string,
      keyPoints: list(string),
      actionItems: list(object({ task: string, owner: nullable(string) })),
    }),
    builtIn: () => summaryFromRules(items),
  });
  await progress(75);

  const text = `${answer.summary}\n\n${answer.keyPoints.map((point) => `• ${point}`).join('\n')}`;
  const actionItems = answer.actionItems.map((a) => (a.owner ? `${a.task} (${a.owner})` : a.task));
  return { engine, summary: text, actionItems, message: `Summary with ${actionItems.length} action items`, ...layoutSummary(text, actionItems, freeSpot(objects), jobId) };
}

function layoutSummary(text, actionItems, spot, jobId) {
  const PAD = 28, WIDTH = 620, CARD_W = 180, CARD_H = 140;
  const textH = textHeight(text, WIDTH, 16) + 24;
  const cols = 3;
  const rows = Math.ceil(actionItems.length / cols);
  const cardsY = spot.y + 60 + textH + 40;
  const focus = { x: spot.x, y: spot.y, w: WIDTH + PAD * 2, h: 60 + textH + 40 + rows * (CARD_H + 20) + PAD };
  const label = { type: 'text', x: spot.x + PAD, w: WIDTH, fill: 'transparent', stroke: 'transparent' };
  const ops = [
    create({ ...focus, id: `${jobId}-frame`, type: 'frame', text: 'Board summary', fill: '#F0FDF4', stroke: '#22C55E' }),
    create({ ...label, id: `${jobId}-text`, y: spot.y + 60, h: textH, text }),
  ];
  if (rows > 0) ops.push(create({ ...label, id: `${jobId}-heading`, y: cardsY - 34, h: 28, text: 'Action items' }));
  actionItems.forEach((item, i) => {
    ops.push(create({
      id: `${jobId}-action-${i}`, type: 'sticky', text: item, fill: '#FED7AA', stroke: '#F97316', w: CARD_W, h: CARD_H,
      x: spot.x + PAD + (i % cols) * (CARD_W + 40), y: cardsY + Math.floor(i / cols) * (CARD_H + 20),
    }));
  });
  return { ops, focus };
}

// ---------- Built-in rules (used when no AI model is available) ----------

const ACTION = /\b(todo|to do|action|need to|needs to|should|must|follow up|fix|add|create|update|write|schedule|assign|investigate|improve|set up)\b/i;

const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

export function summaryFromRules(items) {
  const notes = items.filter((o) => o.type !== 'frame').map((o) => o.text.trim().replace(/\s+/g, ' '));
  const frames = items.filter((o) => o.type === 'frame').map((o) => o.text.trim());
  const actions = notes.filter((text) => ACTION.test(text)).slice(0, 9);
  const topics = frames.length > 0 ? ` It is organised into: ${frames.slice(0, 6).join(', ')}.` : '';
  return {
    summary: `The board has ${notes.length} notes and shapes with text.${topics} ${actions.length} of them describe something to do.`,
    keyPoints: (notes.length > 0 ? notes : frames).filter((n) => !actions.includes(n)).slice(0, 6).map((n) => n.slice(0, 120)),
    actionItems: actions.map((text) => ({
      task: capitalise(text.replace(/@\w+/g, '').replace(/^(todo|action)[:\s-]*/i, '').trim()),
      owner: text.match(/@(\w+)/)?.[1] || null,
    })),
  };
}
