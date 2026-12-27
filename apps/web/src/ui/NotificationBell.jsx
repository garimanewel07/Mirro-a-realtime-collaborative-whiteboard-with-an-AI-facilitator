import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useApi } from './useApi.js';
import { Icon } from './Icon.jsx';
import { timeAgo } from './timeAgo.js';

// `refresh` changes when the board socket says there is something new.
export function NotificationBell({ refresh }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [data, reload] = useApi('/notifications');
  const list = data?.notifications || [];
  const unread = list.filter((n) => !n.read_at).length;

  useEffect(() => {
    if (refresh) reload();
    const timer = setInterval(reload, 15_000);
    return () => clearInterval(timer);
  }, [refresh, reload]);

  async function openNotification(n) {
    setOpen(false);
    await api(`/notifications/${n.id}/read`, 'POST').catch(() => {});
    reload();
    navigate(`/board/${n.board_id}${n.payload.object_id ? `?object=${n.payload.object_id}` : ''}`);
  }

  return (
    <div className="popover-anchor">
      <button className="icon-btn" aria-label={`Notifications, ${unread} unread`} onClick={() => setOpen(!open)}>
        <Icon name="bell" />{unread > 0 && <span className="count">{unread}</span>}
      </button>
      {open && <div className="click-away" onClick={() => setOpen(false)} />}
      {open && (
        <div className="popover notifications">
          <header><strong>Notifications</strong>
            {unread > 0 && <button className="link" onClick={() => api('/notifications/read-all', 'POST').then(reload)}>Mark all read</button>}
          </header>
          {list.length === 0 && <p className="hint">When somebody mentions you or replies to you, it shows up here.</p>}
          {list.map((n) => (
            <button key={n.id} className={n.read_at ? 'notification' : 'notification unread'} onClick={() => openNotification(n)}>
              <span><strong>{n.payload.by}</strong> {n.type === 'reply' ? 'replied to you' : 'mentioned you'}{n.payload.board_name && ` in ${n.payload.board_name}`}</span>
              <span className="quote">{n.payload.body}</span>
              <small>{timeAgo(n.created_at)}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
