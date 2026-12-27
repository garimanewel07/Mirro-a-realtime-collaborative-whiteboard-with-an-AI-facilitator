// A text box placed exactly over the object you are editing. Every key press
// goes straight into the CRDT, so others see you type and nothing is lost.
import { useLayoutEffect, useRef } from 'react';
import { layoutText } from './draw.js';

export function TextEditor({ object, box, view, onChange, onClose }) {
  const input = useRef(null);
  const previous = useRef(object.text);

  useLayoutEffect(() => {
    input.current.focus();
    input.current.select();
  }, []);

  // When somebody else changes the text before my caret, move the caret along.
  useLayoutEffect(() => {
    const el = input.current;
    const old = previous.current, next = object.text;
    if (old === next) return;
    previous.current = next;
    const caret = el.selectionStart;
    el.value = next;
    const changedBefore = old.slice(0, caret) !== next.slice(0, caret);
    const position = changedBefore ? caret + next.length - old.length : caret;
    el.setSelectionRange(position, position);
  }, [object.text]);

  const isLine = object.type === 'connector';
  const layout = isLine ? { size: 13, align: 'center' } : layoutText(object);
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const area = isLine ? { x: middle.x - 80, y: middle.y - 16, w: 160, h: 32 }
    : object.type === 'frame' ? { ...box, h: 48 } : { ...box, h: Math.max(box.h, 34) };

  return (
    <textarea
      ref={input}
      className="text-editor"
      aria-label="Edit text"
      defaultValue={object.text}
      placeholder={isLine ? 'Label' : 'Type something'}
      onChange={(e) => { previous.current = e.target.value; onChange(e.target.value); }}
      onBlur={onClose}
      onKeyDown={(e) => {
        const singleLine = isLine || object.type === 'frame';
        if (e.key === 'Escape' || (e.key === 'Enter' && (singleLine || e.metaKey || e.ctrlKey))) { e.preventDefault(); onClose(); }
        e.stopPropagation();
      }}
      style={{
        left: area.x * view.zoom + view.x, top: area.y * view.zoom + view.y,
        width: area.w * view.zoom, height: area.h * view.zoom,
        fontSize: Math.max(10, layout.size * view.zoom), textAlign: layout.align,
        padding: `${10 * view.zoom}px ${12 * view.zoom}px`,
        background: object.fill === 'transparent' ? '#ffffff' : object.fill,
      }}
    />
  );
}
