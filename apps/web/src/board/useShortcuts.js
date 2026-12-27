import { useEffect, useRef } from 'react';

const TOOL_KEYS = { v: 'select', h: 'hand', s: 'sticky', r: 'rect', o: 'ellipse', t: 'text', l: 'connector', f: 'frame' };

// actions = { setTool, undo, redo, remove, selectAll, copy, paste, duplicate, nudge, clear, showAll }
export function useShortcuts(actions) {
  const latest = useRef(actions);
  latest.current = actions; // always call the newest version of the actions

  useEffect(() => {
    const onKey = (e) => {
      if (/input|textarea|select/i.test(e.target.tagName)) return;
      const a = latest.current;
      const key = e.key.toLowerCase();
      const run = (action) => { e.preventDefault(); action(); };

      if (e.metaKey || e.ctrlKey) {
        if (key === 'z') run(e.shiftKey ? a.redo : a.undo);
        if (key === 'y') run(a.redo);
        if (key === 'a') run(a.selectAll);
        if (key === 'c') run(a.copy);
        if (key === 'v') run(a.paste);
        if (key === 'd') run(a.duplicate);
        return;
      }
      if (key === 'delete' || key === 'backspace') run(a.remove);
      if (key === 'escape') run(a.clear);
      if (e.shiftKey && e.code === 'Digit1') run(a.showAll);
      const step = e.shiftKey ? 20 : 4;
      if (key === 'arrowleft') run(() => a.nudge(-step, 0));
      if (key === 'arrowright') run(() => a.nudge(step, 0));
      if (key === 'arrowup') run(() => a.nudge(0, -step));
      if (key === 'arrowdown') run(() => a.nudge(0, step));
      if (TOOL_KEYS[key] && !e.altKey) run(() => a.setTool(TOOL_KEYS[key]));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
