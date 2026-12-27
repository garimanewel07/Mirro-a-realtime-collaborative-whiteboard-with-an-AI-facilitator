// The boards that are open right now, kept in memory as Yjs documents.
// The REST API, the WebSockets and the AI all change a board through here, so
// they all edit the same CRDT and everybody sees the result live.
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as store from './board-store.js';
import * as pubsub from './pubsub.js';
import * as messages from './messages.js';

const COMPACT_AFTER_UPDATES = 200;
const CLOSE_IDLE_AFTER_MS = 60_000;

const boards = new Map(); // boardId -> live board

export async function openBoard(boardId) {
  let board = boards.get(boardId);
  if (!board) {
    board = createLiveBoard(boardId);
    boards.set(boardId, board);
    board.ready = load(board);
    board.ready.catch(() => boards.delete(boardId)); // allow a retry later
  }
  board.lastUsed = Date.now();
  await board.ready; // everybody waits for the SAME load, nobody sees a half-empty board
  return board;
}

function createLiveBoard(id) {
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null); // the server itself has no cursor
  const board = {
    id, doc, awareness,
    sockets: new Map(), // socket -> Set of awareness client ids it controls
    unsaved: [],        // updates waiting to be written to Postgres
    waiting: [],        // callbacks to run once those updates are written
    saving: false,
    looseUpdates: 0,    // rows in board_updates since the last compaction
    lastUsed: Date.now(),
  };

  // Runs for every change, whoever made it.
  doc.on('update', (update, origin) => {
    if (origin === 'load') return;                 // came from the database
    broadcast(board, messages.updateMessage(update));
    if (origin === 'redis') return;                // the other server saves and shares it
    pubsub.publish(id, 'update', update);
    queueSave(board, update);
  });

  awareness.on('update', ({ added, updated, removed }, origin) => {
    const clients = [...added, ...updated, ...removed];
    const controlled = board.sockets.get(origin);
    if (controlled) added.forEach((client) => controlled.add(client));
    const data = awarenessProtocol.encodeAwarenessUpdate(awareness, clients);
    broadcast(board, messages.awarenessMessage(data));
    if (origin !== 'redis') pubsub.publish(id, 'awareness', data);
  });
  return board;
}

async function load(board) {
  // Subscribe first and load second, so no update can slip in between.
  await pubsub.subscribe(board.id);
  board.looseUpdates = await store.loadInto(board.doc, board.id);
  sayHello(board);
}

function sayHello(board) {
  pubsub.publish(board.id, 'hello', Y.encodeStateVector(board.doc));
}

export function broadcast(board, message) {
  for (const socket of board.sockets.keys()) messages.send(socket, message);
}

// ---------- Editing ----------

// Runs change(doc) as one CRDT transaction and waits until it is on disk.
export async function editBoard(boardId, change) {
  const board = await openBoard(boardId);
  const result = board.doc.transact(() => change(board.doc), 'server');
  if (board.unsaved.length > 0) await new Promise((resolve) => board.waiting.push(resolve));
  return result;
}

// ---------- Saving ----------

function queueSave(board, update) {
  board.unsaved.push(update);
  if (!board.saving) saveLoop(board);
}

// While one INSERT is running, new updates pile up and then go out together as
// a single merged row. Under heavy load this turns thousands of writes into few.
async function saveLoop(board) {
  board.saving = true;
  await Promise.resolve();
  while (board.unsaved.length > 0) {
    const updates = board.unsaved;
    const waiting = board.waiting;
    board.unsaved = [];
    board.waiting = [];
    try {
      await store.saveUpdate(board.id, updates.length === 1 ? updates[0] : Y.mergeUpdates(updates));
      board.looseUpdates++;
    } catch (err) {
      const boardWasDeleted = err.code === '23503';
      if (!boardWasDeleted) {
        console.error('saving failed, will retry', err.message);
        board.unsaved = [...updates, ...board.unsaved];
        board.waiting = [...waiting, ...board.waiting];
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
    }
    waiting.forEach((done) => done());
  }
  board.saving = false;
  if (board.looseUpdates >= COMPACT_AFTER_UPDATES) {
    board.looseUpdates = 0;
    compactQuietly(board.id);
  }
}

function compactQuietly(boardId) {
  return store.compact(boardId).catch((err) => console.error('compaction failed', err.message));
}

// ---------- Closing ----------

// Free the memory of boards nobody is looking at.
setInterval(() => {
  for (const board of boards.values()) {
    const idle = Date.now() - board.lastUsed > CLOSE_IDLE_AFTER_MS;
    if (board.sockets.size > 0) board.lastUsed = Date.now();
    else if (idle && !board.saving && board.unsaved.length === 0) closeBoard(board);
  }
}, 15_000).unref();

function closeBoard(board) {
  boards.delete(board.id);
  pubsub.unsubscribe(board.id);
  board.awareness.destroy();
  board.doc.destroy();
  if (board.looseUpdates > 0) compactQuietly(board.id);
}

// Used when a board is deleted: disconnect everybody.
export function dropBoard(boardId) {
  const board = boards.get(boardId);
  if (!board) return;
  for (const socket of board.sockets.keys()) socket.close(4404, 'board deleted');
}

// Used when the server shuts down.
export async function saveEverything() {
  while ([...boards.values()].some((board) => board.saving)) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// ---------- Small JSON events ("comments changed", "ai job progressed") ----------

const eventListeners = [];
export const onEvent = (listener) => eventListeners.push(listener);

export function sendEvent(boardId, event) {
  deliverEvent(boardId, event);
  pubsub.publish(boardId, 'event', Buffer.from(JSON.stringify(event)));
}

function deliverEvent(boardId, event) {
  const board = boards.get(boardId);
  if (!board) return;
  broadcast(board, messages.eventMessage(event));
  eventListeners.forEach((listener) => listener(board, event));
}

export const openBoardIds = () => [...boards.keys()];

// ---------- Messages from other server instances ----------

pubsub.onMessage((boardId, kind, bytes) => {
  const board = boards.get(boardId);
  if (!board) return;
  if (kind === 'update') Y.applyUpdate(board.doc, bytes, 'redis');
  if (kind === 'awareness') awarenessProtocol.applyAwarenessUpdate(board.awareness, bytes, 'redis');
  if (kind === 'event') deliverEvent(boardId, JSON.parse(Buffer.from(bytes).toString()));
  if (kind === 'hello') {
    // Another server opened this board: send what it is missing, plus our cursors.
    board.ready.then(() => {
      pubsub.publish(boardId, 'update', Y.encodeStateAsUpdate(board.doc, bytes));
      const clients = [...board.awareness.getStates().keys()];
      if (clients.length > 0) {
        pubsub.publish(boardId, 'awareness', awarenessProtocol.encodeAwarenessUpdate(board.awareness, clients));
      }
    }).catch(() => {});
  }
});

// After a Redis outage both sides exchange what they missed.
pubsub.onReconnect(() => {
  for (const board of boards.values()) {
    sayHello(board);
    pubsub.publish(board.id, 'update', Y.encodeStateAsUpdate(board.doc));
  }
});
