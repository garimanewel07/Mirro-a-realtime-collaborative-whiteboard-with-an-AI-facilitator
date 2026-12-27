// Lets several server instances share one board through Redis pub/sub.
// Without REDIS_URL everything here quietly does nothing (single server).
//
// Message kinds: 'hello' (I just opened this board, send me what I miss),
// 'update' (CRDT change), 'awareness' (cursors), 'event' (small JSON events).
import Redis from 'ioredis';
import { nanoid } from 'nanoid';
import { REDIS_URL } from './env.js';

const serverId = nanoid();
const channel = (boardId) => `mirro:board:${boardId}`;
const publisher = REDIS_URL ? new Redis(REDIS_URL, { maxRetriesPerRequest: null }) : null;
const subscriber = REDIS_URL ? new Redis(REDIS_URL, { maxRetriesPerRequest: null }) : null;
publisher?.on('error', (err) => console.error('redis error', err.message));
subscriber?.on('error', (err) => console.error('redis error', err.message));

export function publish(boardId, kind, bytes) {
  if (!publisher) return;
  const message = { from: serverId, kind, data: Buffer.from(bytes).toString('base64') };
  publisher.publish(channel(boardId), JSON.stringify(message)).catch(() => {});
}

export async function subscribe(boardId) {
  await subscriber?.subscribe(channel(boardId));
}

export function unsubscribe(boardId) {
  subscriber?.unsubscribe(channel(boardId)).catch(() => {});
}

export function onMessage(handler) {
  subscriber?.on('message', (name, raw) => {
    const message = JSON.parse(raw);
    if (message.from === serverId) return; // our own message coming back
    handler(name.slice(channel('').length), message.kind, new Uint8Array(Buffer.from(message.data, 'base64')));
  });
}

// Called after Redis was unreachable and came back.
export function onReconnect(handler) {
  let connectedBefore = false;
  subscriber?.on('ready', () => {
    if (connectedBefore) handler();
    connectedBefore = true;
  });
}
