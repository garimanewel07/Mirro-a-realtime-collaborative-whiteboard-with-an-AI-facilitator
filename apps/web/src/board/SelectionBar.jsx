// Actions for the selected objects, shown at the bottom of the canvas.
import { PALETTE } from '@mirro/shared';
import { Icon } from '../ui/Icon.jsx';

export function SelectionBar({ selected, onColor, onLayer, onDuplicate, onDelete, onComment, onCluster }) {
  const notes = selected.filter((o) => o.type === 'sticky').length;
  return (
    <div className="selection-bar" role="toolbar" aria-label="Selected objects">
      {PALETTE.map((color) => (
        <button key={color.fill} className="swatch" style={{ background: color.fill, borderColor: color.stroke }} title="Colour" aria-label={`Colour ${color.fill}`} onClick={() => onColor(color)} />
      ))}
      <span className="divider" />
      {notes >= 2 && <button className="text-btn" onClick={onCluster}><Icon name="spark" size={16} /> Group {notes} notes</button>}
      {selected.length === 1 && <button className="icon-btn" title="Comment" aria-label="Comment" onClick={onComment}><Icon name="comment" size={18} /></button>}
      <button className="icon-btn" title="Bring to front" aria-label="Bring to front" onClick={() => onLayer(1)}><Icon name="front" size={18} /></button>
      <button className="icon-btn" title="Send to back" aria-label="Send to back" onClick={() => onLayer(-1)}><Icon name="behind" size={18} /></button>
      <button className="icon-btn" title="Duplicate (Ctrl+D)" aria-label="Duplicate" onClick={onDuplicate}><Icon name="copy" size={18} /></button>
      <button className="icon-btn" title="Delete" aria-label="Delete" onClick={onDelete}><Icon name="trash" size={18} /></button>
    </div>
  );
}
