// Server side of the AI jobs. The worker does the thinking; this file puts the
// finished result on the board. Life of a job (ai_jobs.status):
//
//   queued -> running (worker) -> ready (worker finished) -> done (on the board)
//                                                         \-> error
import { nanoid } from 'nanoid';
import { q, qAll } from './db.js';
import { openBoardIds, sendEvent } from './live-boards.js';
import { applyOps, toggleOps } from './shared-edits.js';

const now = () => new Date().toISOString();

export function startAiJobLoop() {
  let lastCheck = now();
  const tick = async () => {
    try {
      await applyFinishedJobs();
      lastCheck = await reportProgress(lastCheck);
    } catch (err) {
      console.error('ai job loop', err.message);
    }
    setTimeout(tick, 700).unref();
  };
  tick();
}

async function applyFinishedJobs() {
  // SKIP LOCKED: with two servers running, each job is taken by only one.
  // A job stuck in "applying" means a server crashed: try it again. That is
  // safe because the objects have fixed ids, so nothing is added twice.
  const jobs = (await q(`
    UPDATE ai_jobs SET status='applying', updated_at=$1 WHERE id IN (
      SELECT id FROM ai_jobs WHERE status='ready' OR (status='applying' AND updated_at < $2)
      ORDER BY created_at LIMIT 5 FOR UPDATE SKIP LOCKED)
    RETURNING *`, [now(), new Date(Date.now() - 60_000).toISOString()])).rows;

  for (const job of jobs) {
    try {
      const result = JSON.parse(job.result);
      const undo = await applyOps(job.board_id, job.id, result.ops || []);
      await addComments(job, result.comments || []);
      await q(`UPDATE ai_jobs SET status='done', progress=100, undo_data=$1, applied_at=$2, updated_at=$2 WHERE id=$3`,
        [JSON.stringify(undo), now(), job.id]);
    } catch (err) {
      console.error('could not apply ai job', job.id, err);
      await q(`UPDATE ai_jobs SET status='error', error=$1, updated_at=$2 WHERE id=$3`, ['Could not place the result on the board', now(), job.id]);
    }
  }
}

// Tells the browsers on this server which boards have news about a job.
async function reportProgress(since) {
  const checkedAt = now();
  const boardIds = openBoardIds();
  if (boardIds.length === 0) return checkedAt;
  // look back a little further so clock differences between machines don't matter
  const from = new Date(new Date(since) - 2000).toISOString();
  const rows = await qAll('SELECT DISTINCT board_id FROM ai_jobs WHERE updated_at >= $1 AND board_id = ANY($2)', [from, boardIds]);
  rows.forEach((row) => sendEvent(row.board_id, { type: 'jobs' }));
  return checkedAt;
}

async function addComments(job, comments) {
  for (const comment of comments) {
    await q(`INSERT INTO comments (id, board_id, object_id, user_id, author_name, body, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING`,
      [comment.id, job.board_id, comment.objectId || null, job.created_by, 'AI facilitator', comment.body, now()]);
  }
  if (comments.length > 0) sendEvent(job.board_id, { type: 'comments' });
}

// The "Undo for everyone" / "Redo" button in the AI panel.
export async function toggleJob(job) {
  const direction = job.undone_at ? 'redo' : 'undo';
  await toggleOps(job.board_id, `${job.id}-${direction}-${nanoid(6)}`, JSON.parse(job.undo_data || '[]'), direction);

  const comments = JSON.parse(job.result).comments || [];
  if (direction === 'redo') await addComments(job, comments);
  else if (comments.length > 0) {
    await q('DELETE FROM comments WHERE id = ANY($1)', [comments.map((c) => c.id)]);
    sendEvent(job.board_id, { type: 'comments' });
  }
  await q('UPDATE ai_jobs SET undone_at=$1, updated_at=$2 WHERE id=$3', [direction === 'undo' ? now() : null, now(), job.id]);
  sendEvent(job.board_id, { type: 'jobs' });
  return direction;
}
