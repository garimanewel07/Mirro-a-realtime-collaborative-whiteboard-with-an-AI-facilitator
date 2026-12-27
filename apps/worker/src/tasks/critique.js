// Reviews a system design and leaves comments on the shapes it talks about.
import { list, nullable, object, string, think } from '../llm.js';

export async function critique({ objects, jobId, progress }) {
  // Review the drawn design; only fall back to notes when nothing is drawn.
  const withText = objects.filter((o) => o.type !== 'connector' && o.text.trim());
  const drawn = withText.filter((o) => ['rect', 'ellipse'].includes(o.type));
  const shapes = drawn.length > 0 ? drawn : withText;
  if (shapes.length === 0) throw new Error('Draw a design with some labelled shapes first');

  const label = new Map(shapes.map((o, i) => [o.id, `s${i}`]));
  const byLabel = new Map(shapes.map((o, i) => [`s${i}`, o.id]));
  const arrows = objects.filter((o) => o.type === 'connector' && label.has(o.fromId) && label.has(o.toId));

  await progress(30);
  const { answer, engine } = await think({
    prompt: `Review this system design like a kind but demanding senior engineer.
Give 3 to 6 comments. Each names one specific risk or gap (single point of failure, scaling, data loss,
security, missing monitoring...) and one concrete fix, in at most 45 words.
Attach each comment to the shape it is about, or use null when it concerns the whole design.

Shapes:
${shapes.map((o) => `${label.get(o.id)} (${o.type}): ${JSON.stringify(o.text)}`).join('\n')}

Arrows:
${arrows.map((o) => `${label.get(o.fromId)} -> ${label.get(o.toId)} ${JSON.stringify(o.text)}`).join('\n') || 'none'}`,
    schema: object({ comments: list(object({ shape: nullable(string), body: string })) }),
    builtIn: () => ({ comments: critiqueFromRules(shapes, arrows, label) }),
  });
  await progress(75);

  const comments = answer.comments.map((c, i) => ({
    id: `${jobId}-comment-${i}`, objectId: byLabel.get(c.shape) || null, body: c.body,
  }));
  return { engine, ops: [], comments, message: `Left ${comments.length} comments on the design` };
}

// ---------- Built-in rules (used when no AI model is available) ----------

export function critiqueFromRules(shapes, arrows, label) {
  const find = (regex) => shapes.find((o) => regex.test(o.text));
  const idOf = (shape) => (shape ? label.get(shape.id) : null);
  const database = find(/database|\bdb\b|postgres|mysql|mongo|store/i);
  const api = find(/api|server|service|gateway/i);
  const comments = [];
  const say = (shape, body) => comments.push({ shape: idOf(shape), body });

  if (arrows.length === 0) say(null, 'Nothing is connected yet. Add arrows that show how a request and its data move through the system.');
  if (database && !find(/replica|backup|shard/i)) say(database, 'This is a single point of failure. Add a read replica with automatic failover, and say how often backups run and are tested.');
  if (database && !find(/cache|redis|cdn/i)) say(database, 'Every read hits the database. Put a cache in front of the hot reads and decide how entries expire.');
  if (!database) say(null, 'The design does not show where data is stored. Add the database and what it owns.');
  if (api && !find(/balancer|\blb\b/i)) say(api, 'Only one instance is shown. Run at least two behind a load balancer so a crash or deploy does not take the system down.');
  if (api && !find(/rate|limit|waf/i)) say(api, 'Nothing protects this from abuse. Add rate limiting per user or IP at the entry point.');
  if (!find(/queue|kafka|event|pub.?sub|worker/i)) say(api, 'All work happens during the request. Move slow or retryable work to a queue with a background worker.');
  if (!find(/monitor|metric|log|alert|trac/i)) say(null, 'There is no monitoring. Collect request rate, errors and latency, and alert on them before users notice.');
  return comments.slice(0, 6);
}
