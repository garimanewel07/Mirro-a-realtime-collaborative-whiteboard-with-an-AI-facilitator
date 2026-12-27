// Real browsers against two servers. Needs `npm run build` first.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { newSession, startStack, until } from './stack.mjs';

const A = 'http://localhost:4201';
const useRedis = process.env.TEST_REDIS_URL !== '';
const B = useRedis ? 'http://localhost:4202' : A;
let stack, browser;

before(async () => {
  stack = await startStack({ ports: useRedis ? [4201, 4202] : [4201] });
  browser = await chromium.launch(process.env.CHROME_CHANNEL ? { channel: process.env.CHROME_CHANNEL } : {});
});
after(async () => { await browser?.close(); stack.stop(); });

const objectsOf = async (s) => (await s.viewer('GET', `${s.path}/objects`)).data.objects;
const count = (page) => page.locator('.board').getAttribute('data-object-count').then(Number);

async function open(s, role = 'editor', base = A) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on('pageerror', (err) => page.errors.push(err.message));
  await page.goto(`${base}/board/${s.board_id}?token=${s[`${role}_token`]}`);
  await page.locator('.board[data-loaded=true][data-status=online]').waitFor();
  return page;
}

async function addNote(page, x, y, text) {
  await page.keyboard.press('s');
  await page.mouse.click(x, y);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
}

test('6 browsers on 2 servers edit at once: no lost edits', async () => {
  const s = await newSession(A);
  const pages = await Promise.all(Array.from({ length: 6 }, (_, i) => open(s, i % 2 ? 'owner' : 'editor', i % 3 ? A : B)));
  const PER_PERSON = 5;
  await Promise.all([
    ...pages.map(async (page, p) => {
      for (let i = 0; i < PER_PERSON; i++) await addNote(page, 250 + i * 150, 120 + p * 100, `p${p}-n${i}`);
    }),
    ...Array.from({ length: 60 }, (_, i) => s.editor('POST', `${s.path}/objects`, { type: 'rect', x: 5000 + i, y: 0, w: 9, h: 9, text: `api${i}` })),
  ]);
  const total = 6 * PER_PERSON + 60;
  for (const page of pages) await until(async () => (await count(page)) === total, `browser has ${total} objects, has ${await count(page)}`);
  const texts = new Set((await objectsOf(s)).map((o) => o.text));
  for (let p = 0; p < 6; p++) for (let i = 0; i < PER_PERSON; i++) assert.ok(texts.has(`p${p}-n${i}`), `p${p}-n${i}`);
  for (const page of pages) assert.deepEqual(page.errors, []);
  await Promise.all(pages.map((page) => page.context().close()));
});

test('drag, resize, connect, undo and redo with the mouse', async () => {
  const s = await newSession(A);
  const page = await open(s);
  await addNote(page, 400, 300, 'first');
  await addNote(page, 800, 300, 'second');
  const find = async (text) => (await objectsOf(s)).find((o) => o.text === text);
  await until(async () => (await objectsOf(s)).length === 2 && (await find('second')), 'both notes saved');
  const before = await find('first');

  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(430, 400, { steps: 5 });
  await page.waitForTimeout(700); // a pause must not split the drag into two undo steps
  await page.mouse.move(450, 450, { steps: 5 });
  await page.mouse.up();
  await until(async () => { const o = await find('first'); return o.x === before.x + 50 && o.y === before.y + 150; }, 'note moved');

  await page.keyboard.press('ControlOrMeta+z');
  await until(async () => (await find('first')).y === before.y, 'one undo moves it back');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await until(async () => (await find('first')).y === before.y + 150, 'redo');

  await page.keyboard.press('l');
  await page.mouse.move(450, 450);
  await page.mouse.down();
  await page.mouse.move(800, 300, { steps: 4 });
  await page.mouse.up();
  const connector = await until(async () => (await objectsOf(s)).find((o) => o.type === 'connector'), 'connector');
  assert.deepEqual([connector.fromId, connector.toId], [(await find('first')).id, (await find('second')).id]);

  await page.keyboard.press('Escape');
  await page.mouse.click(800, 300);
  const old = await find('second');
  await page.mouse.move(890, 370); // bottom right corner
  await page.mouse.down();
  await page.mouse.move(950, 420, { steps: 4 });
  await page.mouse.up();
  await until(async () => (await find('second')).w === old.w + 60, 'resized');

  await page.keyboard.press('Delete'); // the arrow goes with its shape
  await until(async () => (await objectsOf(s)).length === 1, 'deleted');
  await page.context().close();
});

test('undo is personal: it never removes a teammate\'s work', async () => {
  const s = await newSession(A);
  const [ann, bob] = [await open(s, 'owner'), await open(s, 'editor', B)];
  await addNote(ann, 400, 300, 'from ann');
  await until(async () => (await count(bob)) === 1, 'bob sees it');
  await addNote(bob, 700, 300, 'from bob');
  await until(async () => (await count(ann)) === 2, 'ann sees it');
  for (let i = 0; i < 5; i++) await ann.keyboard.press('ControlOrMeta+z');
  await until(async () => (await objectsOf(s)).map((o) => o.text).join() === 'from bob', 'only bob\'s note is left');
  await Promise.all([ann.context().close(), bob.context().close()]);
});

test('offline edits survive a reload without internet and merge with other edits', async () => {
  const s = await newSession(A);
  const [ann, bob] = [await open(s, 'owner'), await open(s, 'editor')];
  await addNote(ann, 400, 300, 'shared');
  await until(async () => (await count(bob)) === 1, 'synced');
  await ann.evaluate(() => navigator.serviceWorker.ready);
  await ann.reload(); // now the service worker has a copy of the app
  await ann.locator('.board[data-loaded=true][data-status=online]').waitFor();

  await ann.context().setOffline(true);
  await ann.reload();
  await ann.locator('.board[data-loaded=true]').waitFor();
  assert.equal(await count(ann), 1);
  await addNote(ann, 700, 300, 'written offline');
  const { id } = (await objectsOf(s))[0];
  await s.editor('PATCH', `${s.path}/objects/${id}`, { fill: '#ff0000' });
  await addNote(bob, 700, 600, 'meanwhile online');
  await ann.waitForTimeout(300);
  assert.equal((await objectsOf(s)).length, 2);

  await ann.context().setOffline(false);
  await until(async () => (await objectsOf(s)).length === 3 && (await count(ann)) === 3 && (await count(bob)) === 3, 'merged everywhere');
  await Promise.all([ann.context().close(), bob.context().close()]);
});

test('AI result appears for everybody and Ctrl+Z undoes it for anybody', async () => {
  const s = await newSession(A);
  for (const text of ['app crash', 'login error', 'slow page', 'slow search']) {
    await s.editor('POST', `${s.path}/objects`, { type: 'sticky', x: Math.random() * 400, y: 0, w: 180, h: 140, text });
  }
  const [ann, bob] = [await open(s, 'owner'), await open(s, 'editor', B)];
  await ann.keyboard.press('ControlOrMeta+a');
  await ann.getByRole('button', { name: 'Group 4 notes' }).click();
  for (const page of [ann, bob]) await until(async () => (await count(page)) >= 6, 'theme frames are visible');
  await until(async () => (await bob.locator('.message').innerText().catch(() => '')).includes('Grouped 4 notes'), 'bob is told');

  await bob.keyboard.press('ControlOrMeta+z'); // bob did not start the job
  for (const page of [ann, bob]) await until(async () => (await count(page)) === 4, 'undone for both');
  await bob.keyboard.press('ControlOrMeta+Shift+z');
  await until(async () => (await count(ann)) >= 6, 'redone for both');
  await Promise.all([ann.context().close(), bob.context().close()]);
});

test('viewers cannot edit, not even by writing to the socket directly', async () => {
  const s = await newSession(A);
  const page = await open(s, 'viewer');
  assert.equal(await page.getByRole('button', { name: 'Sticky note' }).count(), 0);
  await page.locator('canvas').dblclick({ position: { x: 500, y: 400 } });

  const { default: WebSocket } = await import('ws');
  const Y = await import('yjs');
  const messages = await import('../apps/server/src/messages.js');
  const { createObject } = await import('@mirro/shared');
  for (const [token, allowed] of [[s.viewer_token, false], [s.commenter_token, false], [s.editor_token, true]]) {
    const socket = new WebSocket(`${A.replace('http', 'ws')}/yjs/${s.board_id}?token=${token}`);
    await new Promise((resolve) => socket.on('open', resolve));
    const doc = new Y.Doc();
    createObject(doc, { id: 'direct', type: 'sticky', x: 0, y: 0, text: 'direct' });
    socket.send(messages.updateMessage(Y.encodeStateAsUpdate(doc)));
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal((await objectsOf(s)).length, allowed ? 1 : 0);
    socket.close();
  }
  await page.context().close();
});

test('losing access takes effect immediately on an open board', async () => {
  const s = await newSession(A);
  const page = await open(s, 'editor', B);
  const { data } = await s.owner('GET', `${s.path}/members`);
  const editor = data.members.find((m) => m.role === 'editor');
  await s.owner('POST', `${s.path}/members`, { email: editor.email, role: 'viewer' });
  await until(async () => (await page.getByRole('button', { name: 'Sticky note' }).count()) === 0, 'editing tools are gone');
  await page.context().close();
});

test('comment with a mention, live notification for the other person', async () => {
  const s = await newSession(A);
  const [ann, bob] = [await open(s, 'owner'), await open(s, 'commenter', B)];
  await bob.getByRole('button', { name: 'Comments' }).click();
  await bob.locator('.panel textarea').first().fill('Please check @Eval ow');
  await bob.locator('.mention-list button').first().click();
  await bob.getByRole('button', { name: 'Comment', exact: true }).click();
  await until(async () => (await ann.locator('.topbar .count').count()) === 1, 'ann has a notification', 5000);
  await Promise.all([ann.context().close(), bob.context().close()]);
});
