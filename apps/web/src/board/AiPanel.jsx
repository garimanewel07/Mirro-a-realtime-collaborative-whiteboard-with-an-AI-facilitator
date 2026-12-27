import { useState } from 'react';
import { timeAgo } from '../ui/timeAgo.js';

const NAMES = { cluster: 'Group notes', text_to_diagram: 'Diagram', summary: 'Summary', critique: 'Design review' };
export const isRunning = (job) => !['done', 'error'].includes(job.status);

export function AiPanel({ jobs, selectedNotes, canEdit, onRun, onToggle, onShow }) {
  const [prompt, setPrompt] = useState('Draw the architecture of a URL shortener');
  const count = selectedNotes.length;

  return (
    <div className="panel-content">
      {!canEdit && <p className="hint">Only editors and owners can run the facilitator. You will still see its results live.</p>}
      <fieldset disabled={!canEdit}>
        <section className="ai-tool">
          <h4>Group sticky notes into themes</h4>
          <p>{count >= 2 ? `${count} notes selected.` : 'Drag a box around some notes first, or run it on all notes.'}</p>
          <button className="btn primary" onClick={() => onRun('cluster', { objectIds: count >= 2 ? selectedNotes : [] })}>
            {count >= 2 ? `Group ${count} selected notes` : 'Group all notes'}
          </button>
        </section>
        <form className="ai-tool" onSubmit={(e) => { e.preventDefault(); onRun('text_to_diagram', { prompt }); }}>
          <h4>Turn text into a diagram</h4>
          <textarea value={prompt} rows={3} aria-label="What to draw" onChange={(e) => setPrompt(e.target.value)} required />
          <button className="btn primary">Draw diagram</button>
        </form>
        <section className="ai-tool">
          <h4>Summarise the board</h4>
          <p>Adds a summary and one note per action item.</p>
          <button className="btn primary" onClick={() => onRun('summary')}>Summarise board</button>
        </section>
        <section className="ai-tool">
          <h4>Critique my system design</h4>
          <p>Leaves review comments on your shapes.</p>
          <button className="btn primary" onClick={() => onRun('critique')}>Review design</button>
        </section>
      </fieldset>

      {jobs.length > 0 && <h4>Recent</h4>}
      {jobs.map((job) => (
        <article key={job.id} className="job">
          <header><strong>{NAMES[job.type]}</strong><small>{isRunning(job) ? `${job.progress}%` : timeAgo(job.created_at)}</small></header>
          {isRunning(job) && <progress value={job.progress} max="100" />}
          {job.error && <p className="error">{job.error}</p>}
          {job.message && <p>{job.message}</p>}
          {job.engine === 'built-in' && <p className="hint">Made with built-in rules because no AI model was available.</p>}
          {job.status === 'done' && (
            <div className="job-actions">
              {job.focus && !job.undone && <button className="link" onClick={() => onShow(job.focus)}>Show</button>}
              {canEdit && <button className="link" onClick={() => onToggle(job)}>{job.undone ? 'Redo for everyone' : 'Undo for everyone'}</button>}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
