// "Draw the architecture of a URL shortener" -> shapes and connectors.
// The model only decides WHAT is in the diagram; the code decides WHERE it goes.
import { boundsOf } from '@mirro/shared';
import { list, object, string, think } from '../llm.js';
import { create, freeSpot } from '../layout.js';

const KINDS = {
  person: { type: 'ellipse', fill: '#FBCFE8', stroke: '#EC4899' },
  service: { type: 'rect', fill: '#DBEAFE', stroke: '#3B82F6' },
  database: { type: 'ellipse', fill: '#FEF08A', stroke: '#EAB308' },
  cache: { type: 'ellipse', fill: '#FED7AA', stroke: '#F97316' },
  queue: { type: 'rect', fill: '#DDD6FE', stroke: '#8B5CF6' },
  external: { type: 'rect', fill: '#FFFFFF', stroke: '#64748B' },
  step: { type: 'rect', fill: '#DCFCE7', stroke: '#22C55E' },
};

export async function textToDiagram({ prompt, objects, jobId, progress }) {
  await progress(30);
  const { answer, engine } = await think({
    prompt: `Turn this request into a diagram: ${JSON.stringify(prompt)}

Return 4 to 14 nodes and the arrows between them, in the direction the data or steps flow.
Node labels: at most 5 words. Arrow labels: at most 4 words, or an empty string.
Every node must be connected. Use kind "step" for process or flow diagrams.`,
    schema: object({
      title: string,
      nodes: list(object({ id: string, label: string, kind: { type: 'string', enum: Object.keys(KINDS) } })),
      edges: list(object({ from: string, to: string, label: string })),
    }),
    builtIn: () => diagramFromRules(prompt),
  });
  await progress(75);
  const { ops, focus } = layoutDiagram(answer, freeSpot(objects), jobId);
  return { engine, ops, focus, message: `Drew "${answer.title}" with ${answer.nodes.length} shapes` };
}

export function layoutDiagram({ title, nodes, edges }, spot, jobId) {
  const known = new Set(nodes.map((n) => n.id));
  const arrows = edges.filter((e) => known.has(e.from) && known.has(e.to) && e.from !== e.to);
  const columns = groupIntoColumns(nodes, arrows);

  const W = 190, H = 90, GAP_X = 130, GAP_Y = 50, PAD = 50, TITLE = 40;
  const tallest = Math.max(...columns.map((column) => column.length));
  const boxes = new Map();
  columns.forEach((column, c) => {
    const offset = ((tallest - column.length) * (H + GAP_Y)) / 2; // centre short columns
    column.forEach((node, r) => {
      const style = KINDS[node.kind] || KINDS.service;
      boxes.set(node.id, {
        id: `${jobId}-node-${node.id}`, ...style, w: W, h: H, text: node.label,
        x: spot.x + PAD + c * (W + GAP_X), y: spot.y + PAD + TITLE + offset + r * (H + GAP_Y),
      });
    });
  });

  const inner = boundsOf([...boxes.values()]);
  const frame = {
    id: `${jobId}-frame`, type: 'frame', text: title, fill: '#F8FAFC', stroke: '#94A3B8',
    x: spot.x, y: spot.y, w: inner.w + PAD * 2, h: tallest * (H + GAP_Y) - GAP_Y + TITLE + PAD * 2,
  };
  const connectors = arrows.map((e, i) => {
    const a = boxes.get(e.from), b = boxes.get(e.to);
    return {
      id: `${jobId}-edge-${i}`, type: 'connector', stroke: '#475569', text: e.label || '',
      fromId: a.id, toId: b.id, // attached: it follows when a shape is moved
      x: a.x + W / 2, y: a.y + H / 2, w: b.x - a.x, h: b.y - a.y,
    };
  });
  const { x, y, w, h } = frame;
  return { ops: [frame, ...boxes.values(), ...connectors].map(create), focus: { x, y, w, h } };
}

// Column = number of steps from a starting node (breadth-first search).
function groupIntoColumns(nodes, edges) {
  const hasIncoming = new Set(edges.map((e) => e.to));
  const level = new Map();
  const starts = nodes.filter((n) => !hasIncoming.has(n.id));
  const queue = (starts.length > 0 ? starts : nodes.slice(0, 1)).map((n) => n.id);
  queue.forEach((id) => level.set(id, 0));
  while (queue.length > 0) {
    const id = queue.shift();
    for (const e of edges) {
      if (e.from === id && !level.has(e.to)) {
        level.set(e.to, level.get(id) + 1);
        queue.push(e.to);
      }
    }
  }
  const columns = [];
  for (const node of nodes) (columns[level.get(node.id) ?? 0] ??= []).push(node);
  return columns;
}

// ---------- Built-in rules (used when no AI model is available) ----------

const EXAMPLES = [
  {
    words: /url|short|link|tiny/, title: 'URL shortener',
    nodes: 'user:person:User|lb:service:Load balancer|api:service:Shortener API|redirect:service:Redirect service|keys:service:Key generator|cache:cache:Redis cache|db:database:URL database|events:queue:Click event queue|stats:service:Analytics',
    edges: 'user>lb:HTTPS|lb>api:POST /shorten|lb>redirect:GET /:code|api>keys:get unique key|api>db:save mapping|redirect>cache:look up|redirect>db:on cache miss|redirect>events:click|events>stats:',
  },
  {
    words: /chat|messag|whatsapp|slack/, title: 'Chat application',
    nodes: 'user:person:User|gw:service:API gateway|auth:service:Auth service|ws:service:Chat service|bus:queue:Redis pub/sub|db:database:Message store|push:service:Push notifications|files:external:Media storage',
    edges: 'user>gw:WebSocket|gw>auth:check token|gw>ws:messages|ws>bus:fan out|ws>db:save|bus>push:offline users|ws>files:uploads',
  },
  {
    words: /shop|commerce|cart|order|store|payment/, title: 'E-commerce platform',
    nodes: 'user:person:Customer|cdn:external:CDN|api:service:API gateway|catalog:service:Catalog service|cart:service:Cart service|orders:service:Order service|pay:external:Payment provider|cache:cache:Product cache|db:database:Orders database|queue:queue:Order events|mail:service:Email service',
    edges: 'user>cdn:|cdn>api:|api>catalog:browse|api>cart:add item|api>orders:checkout|catalog>cache:read|orders>pay:charge|orders>db:save|orders>queue:order placed|queue>mail:receipt',
  },
];
const GENERIC = {
  nodes: 'user:person:User|web:service:Web client|api:service:API server|auth:service:Auth|cache:cache:Cache|db:database:Database|queue:queue:Job queue|worker:service:Background worker',
  edges: 'user>web:|web>api:HTTPS|api>auth:check token|api>cache:read|api>db:read / write|api>queue:slow work|queue>worker:',
};

export function diagramFromRules(prompt) {
  // "Signup -> Verify email -> Dashboard" is drawn exactly as written.
  const steps = prompt.split(/\s*(?:->|→|=>)\s*/).filter(Boolean);
  if (steps.length > 1) {
    return {
      title: 'Flow',
      nodes: steps.map((label, i) => ({ id: `s${i}`, label, kind: 'step' })),
      edges: steps.slice(1).map((_, i) => ({ from: `s${i}`, to: `s${i + 1}`, label: '' })),
    };
  }
  const example = EXAMPLES.find((e) => e.words.test(prompt.toLowerCase())) || { ...GENERIC, title: prompt.slice(0, 60) };
  return {
    title: example.title,
    nodes: example.nodes.split('|').map((text) => {
      const [id, kind, label] = text.split(':');
      return { id, kind, label };
    }),
    edges: example.edges.split('|').map((text) => {
      const [, from, to, label] = text.match(/^(\w+)>(\w+):(.*)$/);
      return { from, to, label };
    }),
  };
}
