// One open board: loads it, connects it and puts canvas, tools and panels together.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { nanoid } from 'nanoid';
import { api } from '../api.js';
import { Loading, useSession } from '../App.jsx';
import { AiPanel, isRunning } from '../board/AiPanel.jsx';
import { Canvas } from '../board/Canvas.jsx';
import { CommentsPanel } from '../board/CommentsPanel.jsx';
import { exportBoard } from '../board/export.js';
import { HistoryPanel } from '../board/HistoryPanel.jsx';
import { newObject } from '../board/newObject.js';
import { SelectionBar } from '../board/SelectionBar.jsx';
import { ShareDialog } from '../board/ShareDialog.jsx';
import { buildTemplate, TEMPLATES } from '../board/templates.js';
import { colorFor, useBoard } from '../board/useBoard.js';
import { useShortcuts } from '../board/useShortcuts.js';
import { listen, voiceIsSupported } from '../board/voice.js';
import { Icon } from '../ui/Icon.jsx';
import { PromptModal } from '../ui/Modal.jsx';
import { NotificationBell } from '../ui/NotificationBell.jsx';
import { useApi } from '../ui/useApi.js';

const TOOLS = [
  ['select', 'Select', 'V'], ['hand', 'Move around', 'H'], ['sticky', 'Sticky note', 'S'], ['rect', 'Rectangle', 'R'],
  ['ellipse', 'Ellipse', 'O'], ['text', 'Text', 'T'], ['connector', 'Connector', 'L'], ['frame', 'Frame', 'F'],
];
const STATUS = { online: 'Live', connecting: 'Connecting', offline: 'Offline. Your edits are kept on this device.' };

// Loads the board's name and my role. Offline it uses what we knew last time.
function useBoardInfo(boardId) {
  const [params, setParams] = useSearchParams();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const shareToken = params.get('share');

  const reload = useCallback(async () => {
    const key = `mirro_board_${boardId}`;
    try {
      if (shareToken) {
        await api(`/boards/${boardId}/join`, 'POST', { share_token: shareToken });
        setParams((p) => { p.delete('share'); return p; }, { replace: true });
      }
      const { board } = await api(`/boards/${boardId}`);
      localStorage.setItem(key, JSON.stringify({ ...board, share_token: undefined }));
      setInfo(board);
    } catch (err) {
      const known = err.offline && JSON.parse(localStorage.getItem(key) || 'null');
      if (known) setInfo((old) => old || known);
      else if (!err.offline || !known) { setInfo(null); setError(err.message); }
    }
  }, [boardId, shareToken, setParams]);
  useEffect(() => { reload(); }, [reload]);
  return { info, setInfo, error, reload };
}

export default function BoardPage() {
  const { boardId } = useParams();
  const { info, setInfo, error, reload } = useBoardInfo(boardId);
  const navigate = useNavigate();
  if (error && !info) return <div className="full-page"><p>{error}</p><button className="btn primary" onClick={() => navigate('/app')}>Back to my boards</button></div>;
  if (!info) return <Loading>Opening board…</Loading>;
  return <Board key={boardId} info={info} setInfo={setInfo} reloadInfo={reload} />;
}

function Board({ info, setInfo, reloadInfo }) {
  const boardId = info.id;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { user } = useSession();
  const canEdit = info.role === 'owner' || info.role === 'editor';
  const canComment = canEdit || info.role === 'commenter';

  const canvas = useRef(null);
  const [tool, setTool] = useState('select');
  const [selection, setSelection] = useState([]);
  const [panel, setPanel] = useState(null);     // comments | ai | history
  const [dialog, setDialog] = useState(null);   // share | rename
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState(null);     // { text, job }
  const [refresh, setRefresh] = useState({ versions: 0, notifications: 0 });

  const [commentData, reloadComments] = useApi(`/boards/${boardId}/comments`);
  const [jobData, reloadJobs] = useApi(`/boards/${boardId}/ai/jobs`);
  const comments = commentData?.comments || [];
  const jobs = jobData?.jobs || [];

  // The server tells us WHAT changed, we fetch the new version of just that.
  const onEvent = useCallback((event) => {
    if (event.type === 'comments') reloadComments();
    if (event.type === 'jobs') reloadJobs();
    if (event.type === 'roles' || event.type === 'board') reloadInfo();
    if (event.type === 'versions' || event.type === 'notifications') setRefresh((r) => ({ ...r, [event.type]: r[event.type] + 1 }));
    if (event.type === 'reconnected') { reloadComments(); reloadJobs(); reloadInfo(); }
  }, [reloadComments, reloadJobs, reloadInfo]);
  const { board, objects, status, loaded, peers } = useBoard(boardId, info.role, user, onEvent);

  const selected = useMemo(() => {
    const ids = new Set(selection);
    return objects.filter((o) => ids.has(o.id));
  }, [objects, selection]);
  const selectedNotes = selected.filter((o) => o.type === 'sticky').map((o) => o.id);
  const commentCounts = useMemo(() => {
    const counts = new Map();
    for (const c of commentData?.comments || []) {
      if (c.object_id && !c.parent_id && !c.resolved_at) counts.set(c.object_id, (counts.get(c.object_id) || 0) + 1);
    }
    return counts;
  }, [commentData]);

  const say = (text, extra) => setToast({ text, ...extra });
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 9000);
    return () => clearTimeout(timer);
  }, [toast]);

  // ---------- AI ----------

  // Announce jobs that finished while this page was open.
  const knownJobs = useRef(null);
  useEffect(() => {
    if (!jobData) return;
    const before = knownJobs.current;
    knownJobs.current = new Map(jobData.jobs.map((job) => [job.id, isRunning(job)]));
    if (!before) return;
    for (const job of jobData.jobs) {
      if (isRunning(job) || before.get(job.id) === false) continue;
      say(job.error || job.message, { job: job.error ? null : job });
      if (job.created_by === user.id) {
        if (job.focus) canvas.current?.showBox(job.focus);
        if (job.type === 'critique' && !job.error) { setSelection([]); setPanel('comments'); }
      }
    }
  }, [jobData, user.id]);

  // Events normally arrive over the socket; this is the safety net.
  const working = jobs.filter(isRunning);
  useEffect(() => {
    if (working.length === 0) return undefined;
    const timer = setInterval(reloadJobs, 2500);
    return () => clearInterval(timer);
  }, [working.length, reloadJobs]);

  async function runAi(type, input) {
    try { await api(`/boards/${boardId}/ai/jobs`, 'POST', { type, input }); reloadJobs(); } catch (err) { say(err.message); }
  }
  async function toggleAi(job) {
    setToast(null);
    try { await api(`/boards/${boardId}/ai/jobs/${job.id}/undo`, 'POST'); reloadJobs(); } catch (err) { say(err.message); }
  }

  // ---------- Editing ----------

  function addAndSelect(list) {
    board.add(list);
    setSelection(list.map((o) => o.id));
  }
  // Copies get new ids; arrows between copied shapes point at the copies.
  function pasteCopies(list, offset = 24) {
    const ids = new Map(list.map((o) => [o.id, nanoid()]));
    addAndSelect(list.map((o) => ({
      ...o, id: ids.get(o.id), x: o.x + offset, y: o.y + offset, createdAt: new Date().toISOString(),
      fromId: ids.get(o.fromId) || o.fromId, toId: ids.get(o.toId) || o.toId,
    })));
  }
  const updateSelected = (fields) => board.update(selected.map((o) => ({ id: o.id, fields: typeof fields === 'function' ? fields(o) : fields })));
  const removeSelected = () => { board.remove(selection); setSelection([]); };
  const setLayer = (direction) => {
    const layers = objects.map((o) => o.z || 0);
    updateSelected({ z: direction > 0 ? Math.max(0, ...layers) + 1 : Math.min(0, ...layers) - 1 });
  };
  const ifEditor = (action) => (...args) => { if (canEdit && board) action(...args); };

  useShortcuts({
    setTool: (next) => { if (canEdit || ['select', 'hand'].includes(next)) setTool(next); },
    undo: ifEditor(() => board.undo()),
    redo: ifEditor(() => board.redo()),
    remove: ifEditor(removeSelected),
    selectAll: () => setSelection(objects.map((o) => o.id)),
    clear: () => { setSelection([]); setTool('select'); },
    copy: () => { if (selected.length > 0) localStorage.setItem('mirro_clipboard', JSON.stringify(selected)); },
    paste: ifEditor(() => pasteCopies(JSON.parse(localStorage.getItem('mirro_clipboard') || '[]'))),
    duplicate: ifEditor(() => pasteCopies(selected)),
    nudge: ifEditor((dx, dy) => updateSelected((o) => ({ x: o.x + dx, y: o.y + dy }))),
    showAll: () => canvas.current?.showAll(),
  });

  function addTemplate(id) {
    const items = buildTemplate(id, objects);
    board.add(items);
    canvas.current?.showBox(items[0]); // the first item is always a frame
  }

  // "New board from template" and links from notifications arrive through the URL.
  useEffect(() => {
    if (!loaded || !board) return;
    const template = params.get('template');
    const objectId = params.get('object');
    if (template && canEdit && objects.length === 0 && TEMPLATES.some((t) => t.id === template)) board.add(buildTemplate(template, []));
    if (objectId) {
      showObject(objectId);
      setPanel('comments');
    }
    if (template || objectId) setParams({}, { replace: true });
  }, [loaded, board, params]);

  function showObject(id) {
    const o = objects.find((item) => item.id === id);
    if (!o) return;
    setSelection([id]);
    canvas.current?.showBox({ x: o.x - 300, y: o.y - 200, w: o.w + 600, h: o.h + 400 });
  }

  // ---------- Voice ----------

  const [stopVoice, setStopVoice] = useState(null);
  const voiceCount = useRef(0);
  function toggleVoice() {
    if (stopVoice) return stopVoice();
    if (!voiceIsSupported) return say('Voice notes need Chrome, Edge or Safari.');
    voiceCount.current = 0;
    const stop = listen({
      onText: (text) => {
        const center = canvas.current.center();
        const n = voiceCount.current++;
        board.add([newObject('sticky', { text, x: center.x - 290 + (n % 3) * 200, y: center.y - 70 + Math.floor(n / 3) * 160 })]);
      },
      onError: say,
      onEnd: () => setStopVoice(null),
    });
    setStopVoice(() => stop);
    say('Listening. Each sentence becomes a sticky note.');
  }

  async function rename(name) {
    try { await api(`/boards/${boardId}`, 'PATCH', { name }); setInfo({ ...info, name }); setDialog(null); } catch (err) { say(err.message); }
  }
  const closeDialog = useCallback(() => setDialog(null), []);
  const togglePanel = (name) => setPanel(panel === name ? null : name);
  const menuAction = (action) => () => { setMenuOpen(false); action(); };
  const exportAs = (format) => menuAction(() => {
    if (objects.length === 0) return say('There is nothing on the board to export yet.');
    exportBoard(format, objects, info.name).catch(() => say('The export did not work. Try again.'));
  });

  return (
    <div className="board" data-status={status} data-loaded={loaded} data-object-count={objects.length}>
      <header className="topbar">
        <button className="icon-btn" aria-label="Back to my boards" onClick={() => navigate('/app')}><Icon name="back" /></button>
        <button className="board-name" disabled={!canEdit} title={canEdit ? 'Rename' : ''} onClick={() => setDialog('rename')}>{info.name}</button>
        <span className={`status ${status}`} role="status">{STATUS[status]}</span>
        {!canEdit && <span className="role">{info.role}</span>}

        <div className="topbar-right">
          <div className="people">
            {[{ id: user.id, name: `${user.name} (you)`, color: colorFor(user.id) }, ...peers].slice(0, 6).map((p) => (
              <span key={p.id} className="avatar" style={{ background: p.color }} title={p.name}>{p.name[0].toUpperCase()}</span>
            ))}
            {peers.length > 5 && <span className="avatar more">+{peers.length - 5}</span>}
          </div>
          <NotificationBell refresh={refresh.notifications} />
          <button className={panel === 'comments' ? 'btn tab active' : 'btn tab'} onClick={() => togglePanel('comments')}><Icon name="comment" size={18} /><span>Comments</span></button>
          <button className={panel === 'ai' ? 'btn tab active' : 'btn tab'} onClick={() => togglePanel('ai')}><Icon name="spark" size={18} /><span>Facilitator</span></button>
          <button className={panel === 'history' ? 'btn tab active' : 'btn tab'} onClick={() => togglePanel('history')}><Icon name="history" size={18} /><span>History</span></button>
          <button className="btn primary" onClick={() => setDialog('share')}>Share</button>
          <div className="popover-anchor">
            <button className="icon-btn" aria-label="More" onClick={() => setMenuOpen(!menuOpen)}><Icon name="menu" /></button>
            {menuOpen && <div className="click-away" onClick={() => setMenuOpen(false)} />}
            {menuOpen && (
              <div className="popover menu">
                <h4>Export</h4>
                {['png', 'svg', 'pdf'].map((f) => <button key={f} onClick={exportAs(f)}>{f.toUpperCase()}</button>)}
                {canEdit && <h4>Add template</h4>}
                {canEdit && TEMPLATES.map((t) => <button key={t.id} onClick={menuAction(() => addTemplate(t.id))}>{t.name}</button>)}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="workspace">
        {board && (
          <Canvas ref={canvas} board={board} objects={objects} loaded={loaded} tool={tool} setTool={setTool} selection={selection}
            setSelection={setSelection} canEdit={canEdit} commentCounts={commentCounts} coveredRight={panel ? 340 : 0} />
        )}
        {!loaded && <div className="canvas-note"><div className="spinner" />Loading objects…</div>}
        {loaded && objects.length === 0 && (
          <div className="canvas-note">{canEdit ? 'Double-click anywhere to add your first note.' : 'This board is empty.'}</div>
        )}

        <div className="tools" role="toolbar" aria-label="Tools">
          {TOOLS.filter(([id]) => canEdit || ['select', 'hand'].includes(id)).map(([id, label, key]) => (
            <button key={id} className={tool === id ? 'icon-btn active' : 'icon-btn'} title={`${label} (${key})`} aria-label={label} aria-pressed={tool === id} onClick={() => setTool(id)}><Icon name={id} /></button>
          ))}
          {canEdit && (
            <>
              <span className="divider" />
              <button className={stopVoice ? 'icon-btn recording' : 'icon-btn'} title="Voice to sticky notes" aria-label="Voice to sticky notes" onClick={toggleVoice}><Icon name="mic" /></button>
              <span className="divider" />
              <button className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" onClick={() => board?.undo()}><Icon name="undo" /></button>
              <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={() => board?.redo()}><Icon name="redo" /></button>
            </>
          )}
        </div>

        {selected.length > 0 && canEdit && (
          <SelectionBar selected={selected} onColor={(color) => updateSelected((o) => (o.type === 'connector' ? { stroke: color.stroke } : o.type === 'text' ? {} : color))}
            onLayer={setLayer} onDuplicate={() => pasteCopies(selected)} onDelete={removeSelected}
            onComment={() => setPanel('comments')} onCluster={() => runAi('cluster', { objectIds: selectedNotes })} />
        )}

        <div className="messages" aria-live="polite">
          {working.map((job) => (
            <div key={job.id} className="message"><div className="spinner small" />The facilitator is working<progress value={job.progress} max="100" /></div>
          ))}
          {toast && (
            <div className="message">
              <span>{toast.text}</span>
              {toast.job?.focus && <button className="link" onClick={() => canvas.current.showBox(toast.job.focus)}>Show</button>}
              {toast.job && canEdit && <button className="link" onClick={() => toggleAi(toast.job)}>Undo</button>}
              <button className="icon-btn" aria-label="Dismiss" onClick={() => setToast(null)}><Icon name="close" size={16} /></button>
            </div>
          )}
        </div>

        {panel && (
          <aside className="panel">
            <header><h3>{{ comments: 'Comments', ai: 'AI facilitator', history: 'Version history' }[panel]}</h3>
              <button className="icon-btn" aria-label="Close panel" onClick={() => setPanel(null)}><Icon name="close" /></button></header>
            {panel === 'comments' && (
              <CommentsPanel boardId={boardId} comments={comments} reload={reloadComments} objects={objects} user={user}
                selected={selected.length === 1 ? selected[0] : null} canComment={canComment} isOwner={info.role === 'owner'} onShowObject={showObject} />
            )}
            {panel === 'ai' && <AiPanel jobs={jobs} selectedNotes={selectedNotes} canEdit={canEdit} onRun={runAi} onToggle={toggleAi} onShow={(box) => canvas.current.showBox(box)} />}
            {panel === 'history' && <HistoryPanel boardId={boardId} canEdit={canEdit} refresh={refresh.versions} onRestored={(v) => say(`Restored "${v.name}"`)} />}
          </aside>
        )}
      </div>

      {dialog === 'share' && <ShareDialog board={info} onChange={(changes) => setInfo({ ...info, ...changes })} onClose={closeDialog} />}
      {dialog === 'rename' && <PromptModal title="Rename board" label="Name" button="Rename" initial={info.name} onSubmit={rename} onClose={closeDialog} />}
    </div>
  );
}
