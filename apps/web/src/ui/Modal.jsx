import { useEffect } from 'react';
import { Icon } from './Icon.jsx';

export function Modal({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-label={title}>
        <header><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
        {children}
      </div>
    </div>
  );
}

// A small form with one text field, used for "new board", "rename" and so on.
export function PromptModal({ title, label, button, initial = '', onSubmit, onClose }) {
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onSubmit(new FormData(e.target).get('value').trim()); }}>
        <label>{label}<input name="value" defaultValue={initial} autoFocus required maxLength={120} /></label>
        <div className="modal-actions"><button className="btn primary">{button}</button></div>
      </form>
    </Modal>
  );
}
