import { useState } from 'react';
import { api } from '../api.js';
import { MembersEditor } from '../ui/MembersEditor.jsx';
import { Modal } from '../ui/Modal.jsx';

export function ShareDialog({ board, onChange, onClose }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const isOwner = board.role === 'owner';
  const path = `/boards/${board.id}/share-link`;
  const link = board.share_token && `${location.origin}/board/${board.id}?share=${board.share_token}`;

  async function run(method, body) {
    setError('');
    try {
      const { share_token = null, share_role } = await api(path, method, body);
      onChange({ share_token, share_role });
    } catch (err) { setError(err.message); }
  }
  async function copy() {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Modal title="Share this board" onClose={onClose}>
      {isOwner && (
        <section className="share-link">
          <h4>Share link</h4>
          {link ? (
            <>
              <div className="invite">
                <input readOnly value={link} aria-label="Share link" onFocus={(e) => e.target.select()} />
                <button className="btn primary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
              </div>
              <div className="share-options">
                <label>People who open it can
                  <select value={board.share_role} onChange={(e) => run('POST', { role: e.target.value })}>
                    <option value="viewer">view</option><option value="commenter">comment</option><option value="editor">edit</option>
                  </select>
                </label>
                <button className="link" onClick={() => run('POST', { role: board.share_role, reset: true })}>New link</button>
                <button className="link danger" onClick={() => run('DELETE')}>Turn off</button>
              </div>
            </>
          ) : <button className="btn" onClick={() => run('POST', { role: 'viewer' })}>Create a share link</button>}
          {error && <p className="error" role="alert">{error}</p>}
        </section>
      )}
      <h4>People on this board</h4>
      <MembersEditor path={`/boards/${board.id}/members`} creatorId={board.owner_id} canManage={isOwner} />
    </Modal>
  );
}
