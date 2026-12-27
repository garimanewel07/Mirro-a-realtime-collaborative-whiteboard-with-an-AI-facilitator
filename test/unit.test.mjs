// Fast tests without a database: the CRDT model and the AI layout code.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { boundsOf, connectorEnds, contains, createObject, listObjects, overlaps, updateObject } from '@mirro/shared';
import { cluster, everyNoteOnce, groupByKeywords } from '../apps/worker/src/tasks/cluster.js';
import { diagramFromRules, layoutDiagram, textToDiagram } from '../apps/worker/src/tasks/diagram.js';
import { critique } from '../apps/worker/src/tasks/critique.js';

function twoPeople() {
  const a = new Y.Doc(), b = new Y.Doc();
  const sync = () => {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  };
  createObject(a, { id: 'n', type: 'sticky', x: 0, y: 0, w: 10, h: 10, text: 'plan the launch' });
  sync();
  return { a, b, sync };
}

test('move + recolour of the same note at the same time keeps both', () => {
  const { a, b, sync } = twoPeople();
  updateObject(a, 'n', { x: 500 });
  updateObject(b, 'n', { fill: 'red' });
  sync();
  assert.deepEqual(listObjects(a), listObjects(b));
  assert.equal(listObjects(a)[0].x, 500);
  assert.equal(listObjects(a)[0].fill, 'red');
});

test('two people typing in the same note keeps both texts', () => {
  const { a, b, sync } = twoPeople();
  updateObject(a, 'n', { text: 'Friday: plan the launch' });
  updateObject(b, 'n', { text: 'plan the launch party' });
  sync();
  assert.equal(listObjects(a)[0].text, 'Friday: plan the launch party');
  assert.equal(listObjects(b)[0].text, 'Friday: plan the launch party');
});

test('the same field changed twice ends up equal for everybody', () => {
  const { a, b, sync } = twoPeople();
  updateObject(a, 'n', { x: 1 });
  updateObject(b, 'n', { x: 2 });
  sync();
  assert.equal(listObjects(a)[0].x, listObjects(b)[0].x);
});

test('boards saved in the old plain-object format still open and can be edited', () => {
  const doc = new Y.Doc();
  doc.getMap('objects').set('old', { type: 'rect', x: 1, y: 1, text: 'old' });
  updateObject(doc, 'old', { x: 9 });
  assert.deepEqual(listObjects(doc), [{ id: 'old', type: 'rect', x: 9, y: 1, text: 'old' }]);
});

test('attached connectors start and end at the edge of their shapes', () => {
  const shapes = { a: { type: 'rect', x: 0, y: 0, w: 100, h: 100 }, b: { type: 'rect', x: 300, y: 0, w: 100, h: 100 } };
  const ends = connectorEnds({ fromId: 'a', toId: 'b', x: 0, y: 0, w: 0, h: 0 }, (id) => shapes[id]);
  assert.deepEqual(ends, { start: { x: 100, y: 50 }, end: { x: 300, y: 50 } });
});

test('AI answers are cleaned: every note lands in exactly one theme', () => {
  const themes = everyNoteOnce([{ label: 'A', notes: [0, 1, 1, 99] }, { label: 'B', notes: [1, 2] }, { label: 'C', notes: [] }], 4);
  assert.deepEqual(themes, [{ label: 'A', notes: [0, 1] }, { label: 'B', notes: [2] }, { label: 'Other', notes: [3] }]);
});

test('keyword grouping matches whole words only', () => {
  assert.equal(groupByKeywords(['we should build a treehouse'])[0].label, 'General'); // "build" contains "ui"
  assert.equal(groupByKeywords(['the app is slow'])[0].label, 'Performance');
});

const context = { jobId: 'job', selectedIds: [], progress: async () => {} };

test('clustered notes end up inside their frame and do not overlap', async () => {
  const objects = ['app crashes', 'login error', 'slow page', 'page load is slow', 'standup meeting too long', 'love the team'].map((text, i) =>
    ({ id: `n${i}`, type: 'sticky', x: i * 7, y: 0, w: 180, h: 140, text }));
  const { ops } = await cluster({ ...context, objects });
  const frames = ops.filter((op) => op.type === 'create').map((op) => op.object);
  const notes = ops.filter((op) => op.type === 'update').map((op) => ({ ...op.fields, w: 180, h: 140 }));
  assert.equal(notes.length, objects.length);
  for (const note of notes) assert.ok(frames.some((f) => contains(f, note)));
  for (const [i, a] of notes.entries()) for (const b of notes.slice(i + 1)) assert.ok(!overlaps(a, b));
  for (const [i, a] of frames.entries()) for (const b of frames.slice(i + 1)) assert.ok(!overlaps(a, b));
});

test('a diagram has attached connectors and stays clear of existing content', async () => {
  const existing = [{ id: 'x', type: 'rect', x: 0, y: 0, w: 400, h: 400, text: '' }];
  const { ops } = await textToDiagram({ ...context, objects: existing, prompt: 'draw the architecture of a URL shortener' });
  const objects = ops.map((op) => op.object);
  const ids = new Set(objects.map((o) => o.id));
  const connectors = objects.filter((o) => o.type === 'connector');
  assert.ok(connectors.length >= 6);
  for (const c of connectors) assert.ok(ids.has(c.fromId) && ids.has(c.toId));
  assert.ok(!overlaps(boundsOf(objects), existing[0]));
});

test('diagram loops do not hang, and arrows in the text are followed', () => {
  const { ops } = layoutDiagram({ title: 't', nodes: [{ id: 'a', label: 'A', kind: 'step' }, { id: 'b', label: 'B', kind: 'step' }], edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'a', to: 'ghost' }] }, { x: 0, y: 0 }, 'j');
  assert.equal(ops.filter((op) => op.object.type === 'connector').length, 2);
  assert.deepEqual(diagramFromRules('Sign up -> Verify -> Done').nodes.map((n) => n.label), ['Sign up', 'Verify', 'Done']);
});

test('critique attaches comments to real shapes', async () => {
  const objects = [{ id: 'db1', type: 'ellipse', x: 0, y: 0, w: 1, h: 1, text: 'Database' }];
  const { comments } = await critique({ ...context, objects });
  assert.ok(comments.some((c) => c.objectId === 'db1'));
});

test('AI model: its answer is used, and a refusal or error falls back to the built-in rules', async () => {
  let reply;
  const { createServer } = await import('http');
  const server = createServer((_req, res) => {
    res.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(reply.body));
  }).listen(0);
  process.env.ANTHROPIC_BASE_URL = `http://localhost:${server.address().port}`;
  process.env.ANTHROPIC_API_KEY = 'test';
  const answer = { title: 'From the model', nodes: [{ id: 'a', label: 'A', kind: 'service' }], edges: [] };
  const message = (stop_reason) => ({ status: 200, body: { type: 'message', stop_reason, content: [{ type: 'text', text: JSON.stringify(answer) }] } });
  const draw = () => textToDiagram({ ...context, objects: [], prompt: 'a chat app' });

  reply = message('end_turn');
  assert.equal((await draw()).message, 'Drew "From the model" with 1 shapes');
  reply = message('refusal');
  assert.equal((await draw()).engine, 'built-in');
  reply = { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'bad key' } } };
  assert.equal((await draw()).engine, 'built-in');

  delete process.env.ANTHROPIC_API_KEY;
  process.env.GEMINI_BASE_URL = process.env.ANTHROPIC_BASE_URL;
  process.env.GEMINI_API_KEY = 'test';
  reply = { status: 200, body: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(answer) }] } }] } };
  assert.deepEqual([(await draw()).engine, (await draw()).message], ['gemini', 'Drew "From the model" with 1 shapes']);
  reply = { status: 429, body: { error: { message: 'free limit reached' } } };
  assert.equal((await draw()).engine, 'built-in');
  delete process.env.GEMINI_API_KEY;

  server.closeAllConnections();
  server.close();
});
