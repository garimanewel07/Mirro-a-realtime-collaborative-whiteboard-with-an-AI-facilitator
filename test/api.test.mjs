// The REST API: test hooks, permissions, comments, history, AI.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { client, inParallel, newSession, runJob, startStack, until } from './stack.mjs';

const BASE = 'http://localhost:4101';
let stack;
before(async () => { stack = await startStack({ ports: [4101] }); });
after(() => stack.stop());

const objectsOf = async (s) => (await s.viewer('GET', `${s.path}/objects`)).data.objects;
const addSticky = async (s, text, x = 0) => (await s.editor('POST', `${s.path}/objects`, { type: 'sticky', x, y: 0, w: 180, h: 140, text })).data.id;
const register = async (name) => {
  const email = `${name}-${Date.now()}@example.com`;
  const { data } = await client(BASE)('POST', '/auth/register', { name, email, password: 'secret1' });
  return { ...data.user, token: data.token, call: client(BASE, data.token) };
};

test('objects: create, read, update, delete and validation', async () => {
  const s = await newSession(BASE);
  for (const type of ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame']) {
    const { status, data } = await s.editor('POST', `${s.path}/objects`, { type, x: 1, y: 2, w: 30, h: 40, text: type });
    assert.equal(status, 200);
    const object = (await objectsOf(s)).find((o) => o.id === data.id);
    assert.deepEqual([object.type, object.x, object.y, object.w, object.h, object.text], [type, 1, 2, 30, 40, type]);
    await s.editor('PATCH', `${s.path}/objects/${data.id}`, { x: 99, text: 'new' });
    const changed = (await objectsOf(s)).find((o) => o.id === data.id);
    assert.deepEqual([changed.x, changed.y, changed.text], [99, 2, 'new']);
    assert.equal((await s.editor('DELETE', `${s.path}/objects/${data.id}`)).status, 200);
  }
  assert.equal((await objectsOf(s)).length, 0);
  assert.equal((await s.editor('POST', `${s.path}/objects`, { type: 'virus' })).status, 400);
  assert.equal((await s.editor('POST', `${s.path}/objects`, { type: 'rect', x: 'left' })).status, 400);
  assert.equal((await s.editor('PATCH', `${s.path}/objects/nope`, { x: 1 })).status, 404);
});

test('roles are enforced on every kind of route', async () => {
  const s = await newSession(BASE);
  const id = await addSticky(s, 'note');
  const body = { type: 'sticky', x: 0, y: 0, w: 1, h: 1, text: 'no' };
  const expectations = [
    // method, path, body, viewer, commenter, editor, owner
    ['GET', '/objects', null, 200, 200, 200, 200],
    ['POST', '/objects', body, 403, 403, 200, 200],
    ['PATCH', `/objects/${id}`, { x: 5 }, 403, 403, 200, 200],
    ['POST', '/comments', { body: 'hi' }, 403, 200, 200, 200],
    ['POST', '/versions', { name: 'v' }, 403, 403, 200, 200],
    ['POST', '/ai/jobs', { type: 'summary' }, 403, 403, 200, 200],
    ['POST', '/share-link', { role: 'editor' }, 403, 403, 403, 200],
    ['PATCH', '', { name: 'renamed' }, 403, 403, 200, 200],
  ];
  for (const [method, path, payload, ...wanted] of expectations) {
    for (const [i, role] of ['viewer', 'commenter', 'editor', 'owner'].entries()) {
      assert.equal((await s[role](method, s.path + path, payload)).status, wanted[i], `${role} ${method} ${path}`);
    }
  }
  assert.equal((await client(BASE)('GET', `${s.path}/objects`)).status, 401);
  assert.equal((await client(BASE, 'fake.token.here')('GET', `${s.path}/objects`)).status, 401);
  const stranger = await register('stranger');
  const stateStatus = async (token) => (await fetch(`${BASE}/api${s.path}/state`, { headers: { Authorization: `Bearer ${token}` } })).status;
  assert.equal(await stateStatus(s.viewer_token), 200);
  assert.equal(await stateStatus(stranger.token), 403);
  assert.equal((await stranger.call('GET', `${s.path}/objects`)).status, 403);
  // a viewer must not learn the link that would make them an editor
  assert.equal((await s.viewer('GET', s.path)).data.board.share_token, undefined);
});

test('share links give access, never lower a role, and can be switched off', async () => {
  const s = await newSession(BASE);
  const { data: link } = await s.owner('POST', `${s.path}/share-link`, { role: 'commenter' });
  const guest = await register('guest');
  assert.equal((await guest.call('POST', `${s.path}/join`, { share_token: 'wrong' })).status, 403);
  assert.equal((await guest.call('POST', `${s.path}/join`, { share_token: link.share_token })).data.role, 'commenter');
  assert.equal((await guest.call('GET', '/boards/shared')).data.boards.length, 1);
  assert.equal((await s.editor('POST', `${s.path}/join`, { share_token: link.share_token })).data.role, 'editor');
  await s.owner('DELETE', `${s.path}/share-link`);
  const late = await register('late');
  assert.equal((await late.call('POST', `${s.path}/join`, { share_token: link.share_token })).status, 403);
});

test('only workspace owners manage members', async () => {
  const [ann, bob, eve] = [await register('ann'), await register('bob'), await register('eve')];
  const { data } = await ann.call('GET', '/workspaces');
  const path = `/workspaces/${data.workspaces[0].id}/members`;
  assert.equal((await ann.call('POST', path, { email: bob.email, role: 'editor' })).status, 200);
  assert.equal((await bob.call('POST', path, { email: eve.email, role: 'owner' })).status, 403);
  assert.equal((await ann.call('POST', path, { email: ann.email, role: 'viewer' })).status, 400);
});

test('300 simultaneous creates and edits: nothing is lost', async () => {
  const s = await newSession(BASE);
  const created = await inParallel(Array.from({ length: 300 }, (_, i) => () =>
    (i % 2 ? s.owner : s.editor)('POST', `${s.path}/objects`, { type: 'sticky', x: i, y: 0, w: 10, h: 10, text: `n${i}` })));
  assert.equal((await objectsOf(s)).length, 300);
  // different fields of the same objects, at the same time
  await inParallel(created.flatMap(({ data }, i) => [
    () => s.owner('PATCH', `${s.path}/objects/${data.id}`, { y: 7 }),
    () => s.editor('PATCH', `${s.path}/objects/${data.id}`, { text: `edited ${i}` }),
  ]));
  const objects = await objectsOf(s);
  assert.ok(objects.every((o) => o.y === 7 && o.text.startsWith('edited')));
});

test('comments: threads, mentions, replies, notifications', async () => {
  const s = await newSession(BASE);
  const id = await addSticky(s, 'note');
  const post = (who, body) => who('POST', `${s.path}/comments`, body);
  const { data: { comment } } = await post(s.commenter, { object_id: id, body: 'Hey @Eval owner, what about this? cc @Eval editors' });
  assert.deepEqual(comment.mentions.map((m) => m.name), ['Eval owner']); // "editors" is not "editor"
  const reply = await post(s.owner, { parent_id: comment.id, body: 'Looks good' });
  assert.equal(reply.data.comment.object_id, id);

  assert.equal((await s.owner('GET', '/notifications')).data.notifications[0].type, 'mention');
  assert.equal((await s.commenter('GET', '/notifications')).data.notifications[0].type, 'reply');
  assert.equal((await s.editor('GET', '/notifications')).data.notifications.length, 0);
  await s.owner('POST', '/notifications/read-all');
  assert.ok((await s.owner('GET', '/notifications')).data.notifications.every((n) => n.read_at));

  assert.equal((await s.commenter('PATCH', `${s.path}/comments/${comment.id}`, { resolved: true })).status, 200);
  assert.equal((await s.editor('DELETE', `${s.path}/comments/${comment.id}`)).status, 403);
});

test('history: restore brings back text, positions and deleted objects', async () => {
  const s = await newSession(BASE);
  const [a, b] = [await addSticky(s, 'keep me'), await addSticky(s, 'delete me', 300)];
  const { data: { version } } = await s.editor('POST', `${s.path}/versions`, { name: 'good' });
  await s.editor('PATCH', `${s.path}/objects/${a}`, { text: 'ruined', x: 999 });
  await s.editor('DELETE', `${s.path}/objects/${b}`);
  await addSticky(s, 'added later');
  assert.equal((await s.editor('POST', `${s.path}/versions/${version.id}/restore`)).status, 200);
  const objects = await objectsOf(s);
  assert.deepEqual(objects.map((o) => [o.id, o.text, o.x]).sort(), [[a, 'keep me', 0], [b, 'delete me', 300]].sort());
  const { data } = await s.viewer('GET', `${s.path}/versions`);
  assert.ok(data.versions.some((v) => v.name.startsWith('Before restoring')));
});

test('AI cluster only touches the selected notes; undo keeps later edits by people', async () => {
  const s = await newSession(BASE);
  const ids = [];
  for (const text of ['app crashes on login', 'error on save', 'page is slow', 'loading takes forever']) ids.push(await addSticky(s, text));
  const other = await addSticky(s, 'not selected', 5);
  const job = await runJob(s, 'cluster', { objectIds: ids });
  assert.equal(job.status, 'done', job.error);
  let objects = await objectsOf(s);
  assert.ok(objects.filter((o) => o.type === 'frame').length >= 2);
  assert.equal(objects.find((o) => o.id === other).x, 5);

  await s.owner('PATCH', `${s.path}/objects/${ids[0]}`, { x: 4321 }); // a person moves one note afterwards
  assert.equal((await s.editor('POST', `${s.path}/ai/jobs/${job.id}/undo`)).data.undone, true);
  objects = await objectsOf(s);
  assert.equal(objects.filter((o) => o.type === 'frame').length, 0);
  assert.equal(objects.find((o) => o.id === ids[1]).x, 0);
  assert.equal(objects.find((o) => o.id === ids[0]).x, 4321);

  await s.editor('POST', `${s.path}/ai/jobs/${job.id}/undo`); // redo
  assert.ok((await objectsOf(s)).some((o) => o.type === 'frame'));
});

test('AI diagram, summary and critique', async () => {
  const s = await newSession(BASE);
  const diagram = await runJob(s, 'text_to_diagram', { prompt: 'draw the architecture of a URL shortener' });
  assert.equal(diagram.status, 'done', diagram.error);
  assert.ok((await objectsOf(s)).filter((o) => o.type === 'connector' && o.fromId && o.toId).length > 5);

  await addSticky(s, 'TODO: write the runbook @Asha');
  const summary = await runJob(s, 'summary');
  assert.ok(summary.actionItems.some((a) => a.includes('runbook')));
  assert.ok((await objectsOf(s)).some((o) => o.text === 'Board summary'));

  const review = await runJob(s, 'critique');
  assert.equal(review.status, 'done');
  const { data } = await s.viewer('GET', `${s.path}/comments`);
  assert.ok(data.comments.some((c) => c.user_name === 'AI facilitator' && c.object_id));
});

test('an AI job that cannot work reports a readable error', async () => {
  const s = await newSession(BASE);
  const job = await runJob(s, 'summary');
  assert.equal(job.status, 'error');
  assert.match(job.error, /no text/);
});

test('everything survives a server crash right after the response', async () => {
  const s = await newSession(BASE);
  await Promise.all(Array.from({ length: 50 }, (_, i) => addSticky(s, `n${i}`)));
  stack.servers[0].kill('SIGKILL');
  await until(() => client(BASE)('GET', '/health').then(() => false, () => true), 'server stopped');
  await stack.startServer(4101);
  assert.equal((await objectsOf(s)).length, 50);
});
