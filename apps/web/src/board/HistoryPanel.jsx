import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { timeAgo } from '../ui/timeAgo.js';
import { useApi } from '../ui/useApi.js';

export function HistoryPanel({ boardId, canEdit, refresh, onRestored }) {
  const path = `/boards/${boardId}/versions`;
  const [data, reload] = useApi(path);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (refresh) reload(); }, [refresh, reload]);

  async function run(action) {
    setError('');
    setBusy(true);
    try { await action(); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  function save(e) {
    e.preventDefault();
    const form = e.target;
    run(async () => { await api(path, 'POST', { name: new FormData(form).get('name') }); form.reset(); await reload(); });
  }

  return (
    <div className="panel-content">
      {canEdit && (
        <form className="invite" onSubmit={save}>
          <input name="name" placeholder="Name this version" aria-label="Version name" maxLength={80} required />
          <button className="btn primary" disabled={busy}>Save</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">Versions are also saved automatically while people work. Restoring keeps a copy of the current board and can be undone.</p>
      {(data?.versions || []).map((v) => (
        <article key={v.id} className="version">
          <div><strong>{v.name}</strong><small>{v.author ? `${v.author}, ` : ''}{timeAgo(v.created_at)}</small></div>
          {canEdit && <button className="btn" disabled={busy} onClick={() => run(async () => { await api(`${path}/${v.id}/restore`, 'POST'); onRestored(v); })}>Restore</button>}
        </article>
      ))}
    </div>
  );
}
