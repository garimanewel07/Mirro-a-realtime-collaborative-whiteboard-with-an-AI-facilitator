// The AI worker: a separate process that takes jobs from the ai_jobs table,
// thinks, and writes the result back. It never edits the board itself; the
// server puts the result on the canvas (apps/server/src/ai-jobs.js).
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env') });
const { llmIsConfigured } = await import('./llm.js');
const { cluster } = await import('./tasks/cluster.js');
const { textToDiagram } = await import('./tasks/diagram.js');
const { summary } = await import('./tasks/summary.js');
const { critique } = await import('./tasks/critique.js');

const TASKS = { cluster, text_to_diagram: textToDiagram, summary, critique };
const MAX_ATTEMPTS = 3;
const STUCK_AFTER_MS = 4 * 60_000;

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://mirro:mirro@localhost:5433/mirro',
  ssl: ['1', 'true'].includes(process.env.DATABASE_SSL) ? { rejectUnauthorized: false } : undefined,
  max: 3,
});
pool.on('error', (err) => console.error('postgres connection error', err.message));
const now = () => new Date().toISOString();

// SKIP LOCKED lets many workers run side by side without taking the same job.
// A job that has been "running" for too long belonged to a crashed worker.
async function takeJob() {
  const { rows } = await pool.query(`
    UPDATE ai_jobs SET status='running', progress=10, attempts=attempts+1, updated_at=$1 WHERE id = (
      SELECT id FROM ai_jobs
      WHERE attempts < $2 AND (status='queued' OR (status='running' AND updated_at < $3))
      ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING *`, [now(), MAX_ATTEMPTS, new Date(Date.now() - STUCK_AFTER_MS).toISOString()]);
  return rows[0];
}

async function run(job) {
  const progress = (percent) =>
    pool.query('UPDATE ai_jobs SET progress=$1, updated_at=$2 WHERE id=$3', [percent, now(), job.id]);
  try {
    const input = JSON.parse(job.input);
    const result = await TASKS[job.type]({ ...input, jobId: job.id, progress });
    // The input holds a copy of the whole board; it is not needed any more.
    await pool.query(`UPDATE ai_jobs SET status='ready', progress=90, result=$1, input='{}', updated_at=$2 WHERE id=$3`,
      [JSON.stringify(result), now(), job.id]);
    console.log(`job ${job.id} ${job.type} finished (${result.engine})`);
  } catch (err) {
    console.error(`job ${job.id} ${job.type} failed`, err);
    await pool.query(`UPDATE ai_jobs SET status='error', error=$1, updated_at=$2 WHERE id=$3`, [err.message, now(), job.id]);
  }
}

console.log(`Mirro AI worker started, using ${llmIsConfigured() ? 'Claude' : 'the built-in rules (no ANTHROPIC_API_KEY)'}`);
while (true) {
  try {
    const job = await takeJob();
    if (job) await run(job);
    else await new Promise((resolve) => setTimeout(resolve, 700));
  } catch (err) {
    console.error('worker loop', err.message);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}
