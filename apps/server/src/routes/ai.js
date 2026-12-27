import { Router } from 'express';
import { nanoid } from 'nanoid';
import { listObjects } from '@mirro/shared';
import { q, qAll, qOne } from '../db.js';
import { requireUser } from '../auth.js';
import { requireBoardRole } from '../permissions.js';
import { openBoard, sendEvent } from '../live-boards.js';
import { toggleJob } from '../ai-jobs.js';
import { HttpError, now, route } from './helpers.js';

export const aiRoutes = Router();

const JOB_TYPES = ['cluster', 'text_to_diagram', 'summary', 'critique'];
const MAX_ACTIVE_JOBS = 5;

// Browsers get a small version of the job, without the full list of operations.
function toClient(job) {
  const result = JSON.parse(job.result || 'null');
  return {
    id: job.id, board_id: job.board_id, type: job.type, status: job.status, progress: job.progress,
    error: job.error, created_by: job.created_by, created_at: job.created_at, undone: Boolean(job.undone_at),
    message: result?.message, engine: result?.engine, focus: result?.focus,
    summary: result?.summary, actionItems: result?.actionItems,
  };
}

aiRoutes.post('/boards/:boardId/ai/jobs', requireUser, requireBoardRole('editor'), route(async (req, res) => {
  const { type, input = {} } = req.body;
  if (!JOB_TYPES.includes(type)) throw new HttpError(400, 'bad_type');
  const prompt = String(input.prompt || '').trim().slice(0, 2000);
  if (type === 'text_to_diagram' && !prompt) throw new HttpError(400, 'missing_prompt');

  const active = await qOne(`SELECT COUNT(*)::int AS n FROM ai_jobs WHERE board_id=$1 AND status IN ('queued','running')`, [req.board.id]);
  if (active.n >= MAX_ACTIVE_JOBS) throw new HttpError(429, 'too_many_ai_jobs');

  // The worker never touches the CRDT: it gets a plain copy of the board.
  const { doc } = await openBoard(req.board.id);
  const objects = listObjects(doc).map(({ id, type, x, y, w, h, text, fromId, toId }) => ({ id, type, x, y, w, h, text, fromId, toId }));
  const selectedIds = Array.isArray(input.objectIds) ? input.objectIds : [];
  const job = { id: nanoid(), board_id: req.board.id, type, status: 'queued', progress: 0, created_by: req.user.id, created_at: now() };
  await q(`INSERT INTO ai_jobs (id, board_id, type, status, progress, input, created_by, created_at, updated_at)
           VALUES ($1,$2,$3,'queued',0,$4,$5,$6,$6)`,
    [job.id, job.board_id, type, JSON.stringify({ prompt, selectedIds, objects }), job.created_by, job.created_at]);
  sendEvent(req.board.id, { type: 'jobs' });
  res.json({ job: toClient(job) });
}));

aiRoutes.get('/boards/:boardId/ai/jobs', requireUser, requireBoardRole('viewer'), route(async (req, res) => {
  const jobs = await qAll('SELECT * FROM ai_jobs WHERE board_id=$1 ORDER BY created_at DESC LIMIT 20', [req.board.id]);
  res.json({ jobs: jobs.map(toClient) });
}));

aiRoutes.get('/boards/:boardId/ai/jobs/:jobId', requireUser, requireBoardRole('viewer'), route(async (req, res) => {
  const job = await qOne('SELECT * FROM ai_jobs WHERE id=$1 AND board_id=$2', [req.params.jobId, req.board.id]);
  if (!job) throw new HttpError(404, 'job_not_found');
  res.json({ job: toClient(job) });
}));

// Undo an AI result for everybody; call it again to redo.
aiRoutes.post('/boards/:boardId/ai/jobs/:jobId/undo', requireUser, requireBoardRole('editor'), route(async (req, res) => {
  const job = await qOne('SELECT * FROM ai_jobs WHERE id=$1 AND board_id=$2', [req.params.jobId, req.board.id]);
  if (!job) throw new HttpError(404, 'job_not_found');
  if (job.status !== 'done') throw new HttpError(400, 'job_not_done');
  res.json({ ok: true, undone: (await toggleJob(job)) === 'undo' });
}));
