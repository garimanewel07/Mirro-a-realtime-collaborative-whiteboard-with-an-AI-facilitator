// Connects one board to React:
//   Y.Doc  <-> server (WebSocket)     live collaboration
//   Y.Doc  <-> IndexedDB              keeps offline edits, even after a reload
//   Y.Doc   -> `objects`              plain list that the canvas draws
import { useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import * as decoding from 'lib0/decoding';
import { WebsocketProvider } from 'y-websocket';
import { IndexeddbPersistence } from 'y-indexeddb';
import { createObject, DEFAULTS, deleteObject, getObjects, getSharedEdits, readObject, updateObject } from '@mirro/shared';
import { getBoardState, getToken } from '../api.js';

const EVENT_MESSAGE = 10; // same number as in apps/server/src/messages.js
const COLORS = ['#4f46e5', '#0d9488', '#ea580c', '#db2777', '#16a34a', '#0891b2', '#9333ea', '#ca8a04', '#dc2626', '#2563eb'];

export function colorFor(id = '') {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

// onEvent({ type: 'comments' | 'jobs' | ... }) is called for server events.
export function useBoard(boardId, role, user, onEvent) {
  const [board, setBoard] = useState(null);
  const [objects, setObjects] = useState([]);
  const [status, setStatus] = useState('connecting'); // connecting | online | offline
  const [loaded, setLoaded] = useState(false);
  const [peers, setPeers] = useState([]);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!role) return;
    const canEdit = role === 'owner' || role === 'editor';
    const doc = new Y.Doc();
    const sharedEdits = getSharedEdits(doc); // must exist before the first update arrives

    const cache = canEdit ? new IndexeddbPersistence(`mirro-${user.id}-${boardId}`, doc) : null;
    cache?.once('synced', () => { if (getObjects(doc).size > 0) { publish(); setLoaded(true); } });

    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    const provider = new WebsocketProvider(`${protocol}://${location.host}/yjs`, boardId, doc, {
      params: { token: getToken() },
      disableBc: true, // tabs must not sync behind the server's back: it checks permissions
    });
    provider.on('status', (e) => setStatus(e.status === 'connected' ? 'online' : 'offline'));
    provider.on('sync', (synced) => {
      if (!synced) return;
      publish(); // show the objects and "loaded" in the same moment
      setLoaded(true);
      onEventRef.current({ type: 'reconnected' });
    });
    // The WebSocket needs a few round trips to start. Meanwhile show the board
    // from one normal request; the socket then only sends what changed since.
    let closed = false;
    getBoardState(boardId).then((state) => {
      if (closed || !state) return;
      Y.applyUpdate(doc, state, 'load');
      publish();
      setLoaded(true);
    });
    provider.on('connection-close', (e) => {
      if (e?.code === 4403 || e?.code === 4404) { // access removed / board deleted
        provider.disconnect();
        onEventRef.current({ type: 'roles' });
      }
    });
    provider.messageHandlers[EVENT_MESSAGE] = (_encoder, decoder) => {
      onEventRef.current(JSON.parse(decoding.readVarString(decoder)));
    };

    // ---------- Undo ----------
    // Each user has their own undo stack. It contains
    //  - their own edits (origin 'local'), and
    //  - shared edits: AI results and restores, which anybody may undo.
    const undo = new Y.UndoManager(getObjects(doc), {
      trackedOrigins: new Set(['local', provider]),
      captureTransaction: (transaction) => {
        if (transaction.origin !== provider) return true;
        const isSharedEdit = provider.synced && transaction.changed.has(sharedEdits);
        if (isSharedEdit) undo.stopCapturing(); // an undo step of its own
        return isSharedEdit;
      },
    });

    // ---------- Y.Doc -> list of plain objects ----------
    const cacheById = new Map();
    let frame = 0;
    const publish = () => {
      frame = 0;
      setObjects([...cacheById.values()].sort(byLayer));
    };
    const refresh = (id) => {
      const value = getObjects(doc).get(id);
      if (value) cacheById.set(id, withDefaults(readObject(id, value)));
      else cacheById.delete(id);
    };
    getObjects(doc).observeDeep((events, transaction) => {
      for (const event of events) {
        if (event.path.length === 0) event.changes.keys.forEach((_, id) => refresh(id));
        else refresh(event.path[0]);
      }
      if (transaction.local) publish();              // my own edits show immediately
      else frame ||= requestAnimationFrame(publish); // others: at most once per screen refresh
    });

    // ---------- Who is here ----------
    provider.awareness.setLocalStateField('user', { id: user.id, name: user.name, color: colorFor(user.id) });
    const updatePeers = () => {
      const byUser = new Map();
      provider.awareness.getStates().forEach((state) => {
        if (state.user && state.user.id !== user.id) byUser.set(state.user.id, state.user);
      });
      const next = [...byUser.values()];
      // Cursor moves also land here; only re-render when somebody joins or leaves.
      setPeers((old) => (old.map((p) => p.id).join() === next.map((p) => p.id).join() ? old : next));
    };
    provider.awareness.on('change', updatePeers);

    // ---------- Everything the UI can do with a board ----------
    const edit = (change) => { if (canEdit) doc.transact(change, 'local'); };
    const newStep = () => undo.stopCapturing();
    setBoard({
      awareness: provider.awareness,
      add(list) {
        newStep();
        edit(() => list.forEach((object) => createObject(doc, object)));
        newStep();
      },
      // changes = [{ id, fields }]
      update(changes) {
        edit(() => changes.forEach(({ id, fields }) => updateObject(doc, id, fields)));
      },
      remove(ids) {
        newStep();
        const gone = new Set(ids);
        edit(() => {
          for (const object of cacheById.values()) { // arrows go with their shape
            if (gone.has(object.fromId) || gone.has(object.toId)) gone.add(object.id);
          }
          gone.forEach((id) => deleteObject(doc, id));
        });
        newStep();
      },
      undo: () => canEdit && undo.undo(),
      redo: () => canEdit && undo.redo(),
      // Everything between these two calls is ONE undo step (dragging, resizing).
      startStep() { newStep(); undo.captureTimeout = Infinity; },
      endStep() { newStep(); undo.captureTimeout = 500; },
    });

    return () => {
      closed = true;
      cancelAnimationFrame(frame);
      undo.destroy();
      provider.destroy();
      cache?.destroy();
      doc.destroy();
      setBoard(null);
      setObjects([]);
      setLoaded(false);
    };
  }, [boardId, role, user.id]);

  return { board, objects, status, loaded, peers };
}

// Frames are always behind everything else, then by layer, then oldest first.
function byLayer(a, b) {
  return (b.type === 'frame') - (a.type === 'frame')
    || (a.z || 0) - (b.z || 0)
    || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)
    || (a.id < b.id ? -1 : 1);
}

function withDefaults(object) {
  const defaults = DEFAULTS[object.type] || DEFAULTS.rect;
  return { x: 0, y: 0, createdAt: '', ...defaults, ...object };
}
