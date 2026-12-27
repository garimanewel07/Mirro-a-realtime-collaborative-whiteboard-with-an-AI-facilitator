// The infinite canvas: draws the board and turns mouse/touch input into edits.
//
// `view` maps board coordinates to screen pixels: screen = board * zoom + offset.
// While dragging, new positions live in `preview` (instant for you) and are
// written to the CRDT about 16 times per second (live for everybody else).
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { boundsOf, connectorEnds, contains, DEFAULTS, overlaps } from '@mirro/shared';
import { drawCommentBadge, drawCursor, drawHandle, drawObject, drawOutline, forgetTextSizes } from './draw.js';
import { objectAt, objectsIn } from './hitTest.js';
import { newObject } from './newObject.js';
import { TextEditor } from './TextEditor.jsx';
import { Icon } from '../ui/Icon.jsx';

const MIN_ZOOM = 0.05, MAX_ZOOM = 4;
const SEND_EVERY_MS = 60;
const LIVE_DRAG_LIMIT = 100; // bigger selections are only written when you let go
const NO_PREVIEW = {};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const corners = (o) => ({
  nw: { x: o.x, y: o.y }, ne: { x: o.x + o.w, y: o.y },
  sw: { x: o.x, y: o.y + o.h }, se: { x: o.x + o.w, y: o.y + o.h },
});
const boxBetween = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

export const Canvas = forwardRef(function Canvas(
  { board, objects, loaded, tool, setTool, selection, setSelection, canEdit, commentCounts, coveredRight }, ref,
) {
  const canvasRef = useRef(null);
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [preview, setPreview] = useState(NO_PREVIEW); // object id -> temporary fields
  const [draft, setDraft] = useState(null);           // selection rectangle or new shape being drawn
  const [editingId, setEditingId] = useState(null);
  const [cursor, setCursor] = useState('default');
  const gesture = useRef(null);  // what the pressed mouse button is currently doing
  const spaceDown = useRef(false);
  const lastSent = useRef(0);

  // The list to draw: stored objects plus my unsaved drag positions.
  const shown = useMemo(
    () => (preview === NO_PREVIEW ? objects : objects.map((o) => (preview[o.id] ? { ...o, ...preview[o.id] } : o))),
    [objects, preview],
  );
  const byId = useMemo(() => new Map(shown.map((o) => [o.id, o])), [shown]);
  const getObject = useCallback((id) => byId.get(id), [byId]);
  const single = selection.length === 1 ? getObject(selection[0]) : null;

  const boxOf = (o) => {
    if (o.type !== 'connector') return o;
    const { start, end } = connectorEnds(o, getObject);
    return boxBetween(start, end);
  };

  // ---------- Drawing ----------

  function draw() {
    const canvas = canvasRef.current;
    if (!canvas || !size.w) return;
    const ctx = canvas.getContext('2d');
    const ratio = window.devicePixelRatio || 1;
    const { zoom } = view;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.setTransform(ratio * zoom, 0, 0, ratio * zoom, ratio * view.x, ratio * view.y);

    // Only draw what is on the screen: this keeps big boards smooth.
    const screen = { x: -view.x / zoom, y: -view.y / zoom, w: size.w / zoom, h: size.h / zoom };
    for (const o of shown) {
      if (overlaps(screen, boxOf(o))) drawObject(ctx, o, getObject, { zoom, hideText: o.id === editingId });
    }
    if (draft?.object) drawObject(ctx, draft.object, getObject, { zoom });

    // What other people have selected, then my own selection.
    const people = [...board.awareness.getStates()].filter(([id, s]) => id !== board.awareness.clientID && s.user);
    for (const [, state] of people) {
      for (const id of state.selection || []) {
        const o = getObject(id);
        if (o) drawOutline(ctx, boxOf(o), state.user.color, zoom);
      }
    }
    for (const id of selection) {
      const o = getObject(id);
      if (o && o.type !== 'connector') drawOutline(ctx, o, '#4f46e5', zoom);
    }
    if (single?.type === 'connector') {
      const { start, end } = connectorEnds(single, getObject);
      [start, end].forEach((p) => drawHandle(ctx, p, zoom));
    } else if (single && canEdit) {
      Object.values(corners(single)).forEach((p) => drawHandle(ctx, p, zoom));
    }
    if (draft?.marquee) {
      const { x, y, w, h } = draft.marquee;
      ctx.fillStyle = 'rgba(79,70,229,0.08)';
      ctx.fillRect(x, y, w, h);
      drawOutline(ctx, draft.marquee, '#4f46e5', zoom, 0);
    }

    // Badges and cursors keep the same size at every zoom level.
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const [id, count] of commentCounts) {
      const o = getObject(id);
      if (!o) continue;
      const box = boxOf(o);
      drawCommentBadge(ctx, (box.x + box.w) * zoom + view.x, box.y * zoom + view.y, count);
    }
    for (const [, state] of people) {
      if (state.cursor) drawCursor(ctx, state.cursor.x * zoom + view.x, state.cursor.y * zoom + view.y, state.user);
    }
  }

  // Redraw after every React update and whenever a remote cursor moves,
  // but never more than once per screen refresh.
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const frame = useRef(0);
  const requestDraw = useCallback(() => {
    frame.current ||= requestAnimationFrame(() => { frame.current = 0; drawRef.current(); });
  }, []);
  useEffect(requestDraw);
  useEffect(() => {
    board.awareness.on('change', requestDraw);
    document.fonts?.ready.then(() => { forgetTextSizes(); requestDraw(); });
    return () => {
      board.awareness.off('change', requestDraw);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [board, requestDraw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const observer = new ResizeObserver(() => {
      const { width, height } = canvas.parentElement.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      setSize({ w: width, h: height });
    });
    observer.observe(canvas.parentElement);
    return () => observer.disconnect();
  }, []);

  // ---------- Pan and zoom ----------

  const toBoard = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: (e.clientX - rect.left - view.x) / view.zoom, y: (e.clientY - rect.top - view.y) / view.zoom };
  };

  // Zooms while keeping the point (px, py) of the screen in place.
  const zoomAt = useCallback((factor, px, py) => setView((v) => {
    const zoom = clamp(v.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    const scale = zoom / v.zoom;
    return { zoom, x: px - (px - v.x) * scale, y: py - (py - v.y) * scale };
  }), []);

  const showBox = useCallback((box) => {
    if (!box || !size.w) return;
    const width = size.w > 700 ? size.w - coveredRight : size.w; // the part not hidden by a panel
    const zoom = clamp(Math.min((width - 160) / box.w, (size.h - 200) / box.h), MIN_ZOOM, 1.2);
    setView({ zoom, x: width / 2 - (box.x + box.w / 2) * zoom, y: size.h / 2 - (box.y + box.h / 2) * zoom });
  }, [size, coveredRight]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const onWheel = (e) => {
      e.preventDefault(); // needs a non-passive listener, so not possible with onWheel={...}
      const rect = canvas.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-clamp(e.deltaY, -25, 25) * 0.01), e.clientX - rect.left, e.clientY - rect.top);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.code !== 'Space' || /input|textarea|select|button/i.test(e.target.tagName)) return;
      e.preventDefault();
      spaceDown.current = e.type === 'keydown';
      setCursor(spaceDown.current ? 'grab' : 'default');
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); };
  }, []);

  // What the rest of the page may ask the canvas to do.
  useImperativeHandle(ref, () => ({
    center: () => ({ x: (size.w / 2 - view.x) / view.zoom, y: (size.h / 2 - view.y) / view.zoom }),
    showBox,
    showAll: () => showBox(boundsOf(shown)),
    edit: (id) => setEditingId(id),
  }));

  // Start by showing the whole board (once: later the view belongs to the user).
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || !size.w || !loaded) return;
    placed.current = true;
    showBox(boundsOf(objects));
  }, [size, objects, loaded, showBox]);

  useEffect(() => { board.awareness.setLocalStateField('selection', selection); }, [board, selection]);
  useEffect(() => { if (editingId && !getObject(editingId)) setEditingId(null); }, [editingId, getObject]);

  // ---------- Mouse and touch ----------

  function handleAt(p) {
    if (!single || !canEdit) return null;
    const near = (q) => Math.hypot(p.x - q.x, p.y - q.y) < 10 / view.zoom;
    if (single.type === 'connector') {
      const { start, end } = connectorEnds(single, getObject);
      return near(start) ? 'start' : near(end) ? 'end' : null;
    }
    return Object.entries(corners(single)).find(([, q]) => near(q))?.[0] || null;
  }

  function onPointerDown(e) {
    if (e.button === 2) return;
    const p = toBoard(e);
    canvasRef.current.setPointerCapture(e.pointerId);

    if (gesture.current?.kind === 'connect') return finishConnector(p); // second click of click-click
    setEditingId(null);
    if (tool === 'hand' || spaceDown.current || e.button === 1) {
      gesture.current = { kind: 'pan', startX: e.clientX - view.x, startY: e.clientY - view.y };
      setCursor('grabbing');
      return;
    }
    if (tool === 'connector' && canEdit) {
      const from = objectAt(p, shown.filter((o) => o.type !== 'connector'), getObject, view.zoom);
      const object = newObject('connector', { x: p.x, y: p.y, w: 0, h: 0, fromId: from?.id });
      gesture.current = { kind: 'connect', start: p, object };
      return;
    }
    if (tool !== 'select' && canEdit) {
      gesture.current = { kind: 'create', start: p };
      return;
    }

    const handle = handleAt(p);
    if (handle) {
      board.startStep();
      gesture.current = { kind: single.type === 'connector' ? 'endpoint' : 'resize', handle, original: single };
      return;
    }
    const hit = objectAt(p, shown, getObject, view.zoom);
    if (!hit) {
      const keep = e.shiftKey ? selection : [];
      setSelection(keep);
      gesture.current = { kind: 'marquee', start: p, keep };
      return;
    }
    if (e.shiftKey) {
      setSelection(selection.includes(hit.id) ? selection.filter((id) => id !== hit.id) : [...selection, hit.id]);
      return;
    }
    const ids = selection.includes(hit.id) ? selection : [hit.id];
    setSelection(ids);
    if (canEdit) gesture.current = { kind: 'move', start: p, originals: thingsToMove(ids) };
  }

  // Moving a frame also moves what is inside it.
  function thingsToMove(ids) {
    const moving = new Set(ids);
    for (const id of ids) {
      const frameObject = getObject(id);
      if (frameObject?.type !== 'frame') continue;
      for (const o of shown) if (o.id !== id && contains(frameObject, boxOf(o))) moving.add(o.id);
    }
    return [...moving].map(getObject).filter((o) => o && !(o.fromId && o.toId)); // attached arrows follow by themselves
  }

  function onPointerMove(e) {
    const p = toBoard(e);
    shareCursor(p);
    const g = gesture.current;
    if (!g) {
      if (spaceDown.current) return;
      const handle = handleAt(p);
      const overObject = tool === 'select' && objectAt(p, shown, getObject, view.zoom);
      setCursor(tool === 'hand' ? 'grab' : tool !== 'select' ? 'crosshair'
        : { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', start: 'move', end: 'move' }[handle]
        || (overObject && canEdit ? 'move' : 'default'));
      return;
    }
    if (g.kind === 'pan') return setView((v) => ({ ...v, x: e.clientX - g.startX, y: e.clientY - g.startY }));
    if (g.kind === 'marquee') {
      const box = boxBetween(g.start, p);
      setDraft({ marquee: box });
      setSelection([...new Set([...g.keep, ...objectsIn(box, shown, getObject).map((o) => o.id)])]);
      return;
    }
    if (g.kind === 'create') {
      const box = boxBetween(g.start, p);
      if (box.w * view.zoom > 8 && box.h * view.zoom > 8) setDraft({ object: newObject(tool, box) });
      return;
    }
    if (g.kind === 'connect') {
      setDraft({ object: { ...g.object, w: p.x - g.object.x, h: p.y - g.object.y } });
      return;
    }

    // The remaining gestures change existing objects.
    let changes;
    if (g.kind === 'move') {
      const dx = p.x - g.start.x, dy = p.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) * view.zoom < 4) return; // a click, not a drag
      if (!g.moved) { g.moved = true; board.startStep(); }
      changes = Object.fromEntries(g.originals.map((o) => [o.id, { x: o.x + dx, y: o.y + dy }]));
    }
    if (g.kind === 'resize') changes = { [g.original.id]: resized(g.original, g.handle, p) };
    if (g.kind === 'endpoint') changes = { [g.original.id]: movedEndpoint(g.original, g.handle, p) };
    g.changes = changes;
    setPreview(changes);
    if (Date.now() - lastSent.current > SEND_EVERY_MS && Object.keys(changes).length <= LIVE_DRAG_LIMIT) {
      lastSent.current = Date.now();
      save(changes);
    }
  }

  function save(changes) {
    board.update(Object.entries(changes).map(([id, fields]) => ({ id, fields })));
  }

  function resized(o, handle, p) {
    const MIN = 30;
    const left = handle.includes('w') ? Math.min(p.x, o.x + o.w - MIN) : o.x;
    const top = handle.includes('n') ? Math.min(p.y, o.y + o.h - MIN) : o.y;
    const right = handle.includes('e') ? Math.max(p.x, o.x + MIN) : o.x + o.w;
    const bottom = handle.includes('s') ? Math.max(p.y, o.y + MIN) : o.y + o.h;
    return { x: left, y: top, w: right - left, h: bottom - top };
  }

  // Drops on a shape attach the arrow to it, drops elsewhere leave it free.
  function movedEndpoint(o, handle, p) {
    const target = objectAt(p, shown.filter((s) => s.type !== 'connector'), getObject, view.zoom);
    const { start, end } = connectorEnds(o, getObject);
    const a = handle === 'start' ? p : start;
    const b = handle === 'end' ? p : end;
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y, [handle === 'start' ? 'fromId' : 'toId']: target?.id ?? null };
  }

  function onPointerUp(e) {
    const g = gesture.current;
    if (!g) return;
    const p = toBoard(e);

    if (g.kind === 'connect') {
      const barelyMoved = Math.hypot(p.x - g.start.x, p.y - g.start.y) * view.zoom < 6;
      if (!barelyMoved) finishConnector(p);
      else if (!g.object.fromId) finishConnector({ x: g.start.x + DEFAULTS.connector.w, y: g.start.y });
      return; // clicked on a shape: now wait for a click on the second one
    }
    gesture.current = null;
    setCursor('default');
    setDraft(null);

    if (g.kind === 'create') {
      const box = boxBetween(g.start, p);
      const { w, h } = DEFAULTS[tool];
      const dragged = box.w * view.zoom > 8 && box.h * view.zoom > 8;
      const object = newObject(tool, dragged ? box : { x: p.x - w / 2, y: p.y - h / 2, w, h });
      board.add([object]);
      setTool('select');
      setSelection([object.id]);
      setEditingId(object.id);
    }
    if (g.changes) {
      save(g.changes);
      setPreview(NO_PREVIEW);
    }
    if (g.moved || g.kind === 'resize' || g.kind === 'endpoint') board.endStep();
  }

  function finishConnector(p) {
    const { object } = gesture.current;
    gesture.current = null;
    setDraft(null);
    setTool('select');
    const to = objectAt(p, shown.filter((o) => o.type !== 'connector' && o.id !== object.fromId), getObject, view.zoom);
    const finished = { ...object, w: p.x - object.x, h: p.y - object.y, toId: to?.id };
    board.add([finished]);
    setSelection([finished.id]);
  }

  // Leaving the select/connector tool cancels a half-drawn arrow.
  useEffect(() => {
    if (gesture.current?.kind === 'connect' && tool !== 'connector') { gesture.current = null; setDraft(null); }
  }, [tool]);

  const lastCursor = useRef(0);
  function shareCursor(p) {
    if (Date.now() - lastCursor.current < 40) return;
    lastCursor.current = Date.now();
    board.awareness.setLocalStateField('cursor', p && { x: Math.round(p.x), y: Math.round(p.y) });
  }

  function onDoubleClick(e) {
    if (!canEdit || tool !== 'select') return;
    const p = toBoard(e);
    const hit = objectAt(p, shown, getObject, view.zoom);
    if (hit) return setEditingId(hit.id);
    const object = newObject('sticky', { x: p.x - DEFAULTS.sticky.w / 2, y: p.y - DEFAULTS.sticky.h / 2 });
    board.add([object]);
    setSelection([object.id]);
    setEditingId(object.id);
  }

  const editing = editingId && getObject(editingId);
  const grid = 26 * view.zoom * (view.zoom < 0.4 ? 4 : 1);

  return (
    <div className="canvas" style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${grid}px ${grid}px` }}>
      <canvas
        ref={canvasRef}
        data-testid="board-canvas"
        aria-label={`Whiteboard with ${objects.length} objects`}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { lastCursor.current = 0; board.awareness.setLocalStateField('cursor', null); }}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      />
      {editing && canEdit && (
        <TextEditor
          key={editing.id}
          object={editing}
          box={boxOf(editing)}
          view={view}
          onChange={(text) => board.update([{ id: editing.id, fields: { text } }])}
          onClose={() => setEditingId(null)}
        />
      )}
      <div className="zoom-bar">
        <button onClick={() => zoomAt(1 / 1.25, size.w / 2, size.h / 2)} title="Zoom out" aria-label="Zoom out"><Icon name="minus" /></button>
        <button className="zoom-value" onClick={() => zoomAt(1 / view.zoom, size.w / 2, size.h / 2)} title="Zoom to 100%">{Math.round(view.zoom * 100)}%</button>
        <button onClick={() => zoomAt(1.25, size.w / 2, size.h / 2)} title="Zoom in" aria-label="Zoom in"><Icon name="plus" /></button>
        <button onClick={() => showBox(boundsOf(shown))} title="Show everything (Shift+1)" aria-label="Show everything"><Icon name="fit" /></button>
      </div>
    </div>
  );
});
