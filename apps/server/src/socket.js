// The realtime endpoint: ws://host/yjs/<boardId>?token=<jwt>
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as decoding from 'lib0/decoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import { getUserFromToken } from './auth.js';
import { getBoardAccess, roleAtLeast } from './permissions.js';
import { openBoard, onEvent } from './live-boards.js';
import * as messages from './messages.js';

const SYNC_STEP_1 = 0; // "here is what I have, send me the rest"

export function attachWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 20 * 1024 * 1024 });

  server.on('upgrade', async (request, rawSocket, head) => {
    rawSocket.on('error', () => {});
    const refuse = (status) => rawSocket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    try {
      const url = new URL(request.url, 'http://localhost');
      const boardId = url.pathname.match(/^\/yjs\/([\w-]+)$/)?.[1];
      if (!boardId) return refuse('404 Not Found');

      const user = await getUserFromToken(url.searchParams.get('token'));
      if (!user) return refuse('401 Unauthorized');
      const { role } = await getBoardAccess(boardId, user.id);
      if (!role) return refuse('403 Forbidden');

      wss.handleUpgrade(request, rawSocket, head, (socket) => {
        socket.userId = user.id;
        socket.role = role;
        connect(socket, boardId);
      });
    } catch (err) {
      console.error('websocket upgrade failed', err);
      refuse('500 Internal Server Error');
    }
  });

  dropDeadConnections(wss);
}

function connect(socket, boardId) {
  // The browser talks immediately, but the board may still be loading.
  // Chaining on the same promise keeps the messages, in order.
  const opening = openBoard(boardId);
  socket.on('message', async (data) => {
    try {
      handleMessage(socket, await opening, new Uint8Array(data));
    } catch (err) {
      console.error('bad websocket message', err.message);
    }
  });
  socket.on('error', () => {});
  socket.on('close', () => opening.then((board) => disconnect(socket, board)).catch(() => {}));

  opening.then((board) => {
    if (socket.readyState !== socket.OPEN) return;
    board.sockets.set(socket, new Set());
    messages.send(socket, messages.askForMissingMessage(board.doc));
    const clients = [...board.awareness.getStates().keys()];
    if (clients.length > 0) {
      const data = awarenessProtocol.encodeAwarenessUpdate(board.awareness, clients);
      messages.send(socket, messages.awarenessMessage(data));
    }
  }).catch((err) => {
    console.error('could not open board', boardId, err.message);
    socket.close(1011, 'could not open board');
  });
}

function handleMessage(socket, board, bytes) {
  const decoder = decoding.createDecoder(bytes);
  const type = decoding.readVarUint(decoder);

  if (type === messages.SYNC) {
    const step = decoding.readVarUint(decoder);
    const data = decoding.readVarUint8Array(decoder);
    if (step === SYNC_STEP_1) {
      messages.send(socket, messages.missingChangesMessage(board.doc, data));
    } else if (roleAtLeast(socket.role, 'editor')) {
      // Permission check for realtime edits: anything a viewer or commenter
      // sends is ignored here, no matter what their browser allows.
      Y.applyUpdate(board.doc, data, socket);
    }
  }
  if (type === messages.AWARENESS && board.sockets.has(socket)) {
    awarenessProtocol.applyAwarenessUpdate(board.awareness, decoding.readVarUint8Array(decoder), socket);
  }
}

function disconnect(socket, board) {
  const clients = board.sockets.get(socket);
  if (!clients) return;
  board.sockets.delete(socket);
  board.lastUsed = Date.now();
  awarenessProtocol.removeAwarenessStates(board.awareness, [...clients], null); // hide their cursor
}

// When somebody's role changes, update the people who are connected right now.
onEvent((board, event) => {
  if (event.type !== 'roles') return;
  for (const socket of board.sockets.keys()) {
    getBoardAccess(board.id, socket.userId).then(({ role }) => {
      socket.role = role;
      if (!role) socket.close(4403, 'access removed');
    }).catch(() => socket.close(1011, 'role check failed'));
  }
});

function dropDeadConnections(wss) {
  setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.waitingForPong) { socket.terminate(); continue; }
      socket.waitingForPong = true;
      socket.once('pong', () => { socket.waitingForPong = false; });
      socket.ping();
    }
  }, 30_000).unref();
}
