import { useState } from 'react';
import { api } from '../api.js';
import { useApi } from '../ui/useApi.js';
import { timeAgo } from '../ui/timeAgo.js';
import { colorFor } from './useBoard.js';

// Shows every thread, or only those on the selected object.
export function CommentsPanel({ boardId, comments, reload, selected, objects, canComment, user, isOwner, onShowObject }) {
  const [showResolved, setShowResolved] = useState(false);
  const [error, setError] = useState('');
  const [data] = useApi(`/boards/${boardId}/members`);
  const members = data?.members || [];

  async function run(action) {
    setError('');
    try { await action(); await reload(); return true; } catch (err) { setError(err.message); return false; }
  }
  const post = (body, extra) => run(() => api(`/boards/${boardId}/comments`, 'POST', { body, ...extra }));

  const threads = comments
    .filter((c) => !c.parent_id && (showResolved || !c.resolved_at) && (!selected || c.object_id === selected.id))
    .reverse();
  const nameOf = (id) => {
    const o = objects.find((item) => item.id === id);
    return o ? `${o.type}${o.text ? `: ${o.text.slice(0, 40)}` : ''}` : 'a deleted object';
  };

  return (
    <div className="panel-content">
      {canComment ? (
        <CommentForm
          key={selected?.id || 'board'} members={members} button="Comment"
          placeholder={selected ? `Comment on this ${selected.type}. Type @ to mention.` : 'Comment on the whole board, or select an object first.'}
          onSubmit={(body) => post(body, { object_id: selected?.id })}
        />
      ) : <p className="hint">You can read comments here. Ask an owner for comment access to join in.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <label className="check"><input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved</label>
      {threads.length === 0 && <p className="hint">{selected ? 'No comments on this object.' : 'No open comments.'}</p>}
      {threads.map((thread) => (
        <article key={thread.id} className={thread.resolved_at ? 'thread resolved' : 'thread'}>
          {thread.object_id && <button className="link thread-target" onClick={() => onShowObject(thread.object_id)}>{nameOf(thread.object_id)}</button>}
          {[thread, ...comments.filter((c) => c.parent_id === thread.id)].map((c) => (
            <div key={c.id} className="comment">
              <span className="avatar small" style={{ background: c.author_name ? '#4f46e5' : colorFor(c.user_id) }}>{c.author_name ? 'AI' : c.user_name[0].toUpperCase()}</span>
              <div>
                <strong>{c.user_name}</strong> <small>{timeAgo(c.created_at)}</small>
                <p>{highlight(c.body, c.mentions)}</p>
              </div>
              {canComment && (c.user_id === user.id || isOwner) && <button className="link quiet" onClick={() => run(() => api(`/boards/${boardId}/comments/${c.id}`, 'DELETE'))}>Delete</button>}
            </div>
          ))}
          {canComment && (
            <div className="thread-actions">
              {!thread.resolved_at && <CommentForm compact members={members} button="Reply" placeholder="Reply" onSubmit={(body) => post(body, { parent_id: thread.id })} />}
              <button className="link" onClick={() => run(() => api(`/boards/${boardId}/comments/${thread.id}`, 'PATCH', { resolved: !thread.resolved_at }))}>
                {thread.resolved_at ? 'Reopen' : 'Resolve'}
              </button>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

// Makes the "@Name" parts of a comment stand out.
function highlight(body, mentions) {
  const names = mentions.map((m) => `@${m.name}`).sort((a, b) => b.length - a.length);
  if (names.length === 0) return body;
  const pattern = new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'i');
  return body.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

function CommentForm({ members, button, placeholder, compact, onSubmit }) {
  const [text, setText] = useState('');
  const typed = text.match(/@([\p{L}\p{N} ._-]*)$/u)?.[1]; // the name being typed after "@"
  const matches = typed === undefined ? [] : members.filter((m) => m.name.toLowerCase().startsWith(typed.toLowerCase())).slice(0, 5);
  const mention = (member) => setText(`${text.slice(0, text.length - typed.length)}${member.name} `);

  async function submit(e) {
    e?.preventDefault();
    if (text.trim() && await onSubmit(text.trim())) setText('');
  }
  return (
    <form className={compact ? 'comment-form compact' : 'comment-form'} onSubmit={submit}>
      <textarea
        value={text} placeholder={placeholder} aria-label={placeholder} rows={compact ? 1 : 3}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Tab' && matches.length > 0) { e.preventDefault(); mention(matches[0]); }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
        }}
      />
      {matches.length > 0 && (
        <div className="mention-list">
          {matches.map((m) => <button type="button" key={m.id} onClick={() => mention(m)}>{m.name} <small>{m.email}</small></button>)}
        </div>
      )}
      {(!compact || text) && <button className="btn primary" disabled={!text.trim()}>{button}</button>}
    </form>
  );
}
