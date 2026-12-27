// List of people with their role + a form to invite somebody.
// Used for workspaces and for single boards: `path` is the REST collection.
import { useState } from 'react';
import { api } from '../api.js';
import { useApi } from './useApi.js';
import { Icon } from './Icon.jsx';

const ROLES = ['viewer', 'commenter', 'editor', 'owner'];

function RoleSelect(props) {
  return <select aria-label="Role" {...props}>{ROLES.map((role) => <option key={role}>{role}</option>)}</select>;
}

export function MembersEditor({ path, creatorId, canManage }) {
  const [data, reload] = useApi(path);
  const [error, setError] = useState('');

  async function run(action) {
    setError('');
    try { await action(); reload(); } catch (err) { setError(err.message); }
  }
  function invite(e) {
    e.preventDefault();
    const form = e.target;
    run(async () => { await api(path, 'POST', Object.fromEntries(new FormData(form))); form.reset(); });
  }

  return (
    <div className="members">
      {canManage && (
        <form className="invite" onSubmit={invite}>
          <input name="email" type="email" placeholder="Email of a Mirro user" aria-label="Email" required />
          <RoleSelect name="role" defaultValue="editor" />
          <button className="btn primary">Add</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <ul>
        {(data?.members || []).map((member) => {
          const fixed = !canManage || member.id === creatorId;
          return (
            <li key={member.id}>
              <span><strong>{member.name}</strong><small>{member.email}</small></span>
              {fixed ? <span className="role">{member.role}</span> : (
                <RoleSelect value={member.role} onChange={(e) => run(() => api(path, 'POST', { email: member.email, role: e.target.value }))} />
              )}
              {!fixed && member.direct !== false && (
                <button className="icon-btn" aria-label={`Remove ${member.name}`} onClick={() => run(() => api(`${path}/${member.id}`, 'DELETE'))}><Icon name="close" size={16} /></button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
