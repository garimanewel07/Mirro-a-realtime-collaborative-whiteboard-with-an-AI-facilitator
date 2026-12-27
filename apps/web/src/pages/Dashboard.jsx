import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { colorFor } from '../board/useBoard.js';
import { TEMPLATES } from '../board/templates.js';
import { Icon, Logo } from '../ui/Icon.jsx';
import { MembersEditor } from '../ui/MembersEditor.jsx';
import { Modal, PromptModal } from '../ui/Modal.jsx';
import { NotificationBell } from '../ui/NotificationBell.jsx';
import { timeAgo } from '../ui/timeAgo.js';
import { useApi } from '../ui/useApi.js';

export default function Dashboard() {
  const navigate = useNavigate();
  const { user, signOut } = useSession();
  const [data, reloadWorkspaces, workspacesError] = useApi('/workspaces');
  const [shared] = useApi('/boards/shared');
  const [selectedId, setSelectedId] = useState(null);
  const [dialog, setDialog] = useState(null); // 'workspace' | 'board' | 'members'
  const [error, setError] = useState('');
  const closeDialog = useCallback(() => setDialog(null), []);

  const workspaces = data?.workspaces || [];
  const workspace = workspaces.find((w) => w.id === selectedId) || workspaces[0];
  const canCreate = ['owner', 'editor'].includes(workspace?.my_role);

  async function createWorkspace(name) {
    try {
      const { workspace: created } = await api('/workspaces', 'POST', { name });
      await reloadWorkspaces();
      setSelectedId(created.id);
      setDialog(null);
    } catch (err) { setError(err.message); }
  }
  async function createBoard(name, template) {
    try {
      const { board } = await api(`/workspaces/${workspace.id}/boards`, 'POST', { name });
      navigate(`/board/${board.id}${template ? `?template=${template}` : ''}`);
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="dashboard">
      <header className="topbar">
        <Logo />
        <div className="topbar-right">
          <NotificationBell />
          <span className="avatar" style={{ background: colorFor(user.id) }}>{user.name[0].toUpperCase()}</span>
          <span className="user-name">{user.name}</span>
          <button className="btn" onClick={signOut}>Sign out</button>
        </div>
      </header>
      <div className="dashboard-body">
        <nav aria-label="Workspaces">
          <h2>Workspaces</h2>
          {workspaces.map((w) => (
            <button key={w.id} className={w === workspace ? 'nav-item active' : 'nav-item'} onClick={() => setSelectedId(w.id)}>{w.name}</button>
          ))}
          <button className="nav-item add" onClick={() => setDialog('workspace')}><Icon name="plus" size={16} /> New workspace</button>
        </nav>
        <main>
          {(error || workspacesError) && <p className="error" role="alert">{error || workspacesError.message}</p>}
          {workspace && (
            <>
              <div className="page-title">
                <h1>{workspace.name}</h1>
                <button className="btn" onClick={() => setDialog('members')}>Members</button>
              </div>
              {canCreate && (
                <div className="start-row">
                  <button className="start-card blank" onClick={() => setDialog('board')}><Icon name="plus" /> Blank board</button>
                  {TEMPLATES.map((t) => (
                    <button key={t.id} className={`start-card ${t.id}`} onClick={() => createBoard(t.name, t.id)}>{t.name}</button>
                  ))}
                </div>
              )}
              <WorkspaceBoards key={workspace.id} workspace={workspace} onError={setError} />
            </>
          )}
          {shared?.boards.length > 0 && (
            <>
              <h2 className="section-title">Shared with me</h2>
              <div className="board-grid">{shared.boards.map((b) => <BoardCard key={b.id} board={b} note={b.role} />)}</div>
            </>
          )}
        </main>
      </div>

      {dialog === 'workspace' && <PromptModal title="New workspace" label="Name" button="Create workspace" onSubmit={createWorkspace} onClose={closeDialog} />}
      {dialog === 'board' && <PromptModal title="New board" label="Name" button="Create board" onSubmit={(name) => createBoard(name)} onClose={closeDialog} />}
      {dialog === 'members' && (
        <Modal title={`Members of ${workspace.name}`} onClose={closeDialog}>
          <p className="hint">A role here applies to every board in this workspace, unless a board sets its own.</p>
          <MembersEditor path={`/workspaces/${workspace.id}/members`} creatorId={workspace.owner_id} canManage={workspace.my_role === 'owner'} />
        </Modal>
      )}
    </div>
  );
}

function WorkspaceBoards({ workspace, onError }) {
  const { user } = useSession();
  const [data, reload] = useApi(`/workspaces/${workspace.id}/boards`);
  if (!data) return null;
  if (data.boards.length === 0) return <p className="hint">No boards yet. Start with a blank one or a template.</p>;

  async function remove(board) {
    if (!confirm(`Delete "${board.name}" for everyone? This cannot be undone.`)) return;
    try { await api(`/boards/${board.id}`, 'DELETE'); reload(); } catch (err) { onError(err.message); }
  }
  return (
    <div className="board-grid">
      {data.boards.map((b) => (
        <BoardCard key={b.id} board={b} onDelete={workspace.my_role === 'owner' || b.owner_id === user.id ? () => remove(b) : null} />
      ))}
    </div>
  );
}

function BoardCard({ board, note, onDelete }) {
  const navigate = useNavigate();
  const color = colorFor(board.id);
  return (
    <div className="board-card">
      <button className="board-open" onClick={() => navigate(`/board/${board.id}`)}>
        <span className="board-swatch" style={{ '--c': color }} />
        <strong>{board.name}</strong>
        <small>{note ? `${note}, ` : ''}edited {timeAgo(board.updated_at)}</small>
      </button>
      {onDelete && <button className="icon-btn" aria-label={`Delete ${board.name}`} onClick={onDelete}><Icon name="trash" size={16} /></button>}
    </div>
  );
}
