// Runs alone (after the other tests) so the measurements are fair.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { inParallel, newSession, startStack } from './stack.mjs';

const BASE = 'http://localhost:4301';
let stack, browser;
before(async () => {
  stack = await startStack({ ports: [4301] });
  browser = await chromium.launch(process.env.CHROME_CHANNEL ? { channel: process.env.CHROME_CHANNEL } : {});
});
after(async () => { await browser?.close(); stack.stop(); });

test('2,000 objects: opens in under 2 seconds and pans smoothly', async (t) => {
  const began = Date.now();
  const s = await newSession(BASE);
  await inParallel(Array.from({ length: 2000 }, (_, i) => () => s.editor('POST', `${s.path}/objects`, {
    type: ['sticky', 'rect', 'ellipse'][i % 3], x: (i % 50) * 200, y: Math.floor(i / 50) * 160, w: 180, h: 140, text: `Note number ${i} with some text`,
  })));
  t.diagnostic(`creating them over REST: ${Date.now() - began} ms`);
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const start = Date.now();
  await page.goto(`${BASE}/board/${s.board_id}?token=${s.editor_token}`);
  await page.locator('.board[data-object-count="2000"]').waitFor();
  const loadMs = Date.now() - start;

  await page.mouse.move(700, 450);
  const fps = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas');
    let frames = 0;
    const begin = performance.now();
    while (performance.now() - begin < 2000) {
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaX: 12, deltaY: 6, bubbles: true, cancelable: true }));
      await new Promise(requestAnimationFrame);
      frames++;
    }
    return Math.round(frames / ((performance.now() - begin) / 1000));
  });
  t.diagnostic(`open: ${loadMs} ms, panning with all objects visible: ${fps} fps`);
  assert.ok(loadMs < 2000, `took ${loadMs} ms`);
  assert.ok(fps >= 30, `${fps} fps`);
  await context.close();
});
