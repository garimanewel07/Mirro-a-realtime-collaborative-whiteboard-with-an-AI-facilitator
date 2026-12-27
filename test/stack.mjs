// Starts what the tests need: two servers (joined by Redis when REDIS_URL is
// set) and one AI worker, on their own ports and their own database.
import { spawn } from 'child_process';
import pg from 'pg';

const DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://mirro:mirro@localhost:5433/mirro_test';
const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6380';

async function createDatabase() {
  const url = new URL(DATABASE_URL);
  const name = url.pathname.slice(1);
  url.pathname = '/postgres';
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  await client.query(`CREATE DATABASE "${name}"`).catch((err) => { if (err.code !== '42P04') throw err; });
  await client.end();
}

export async function startStack({ ports, env = {} }) {
  await createDatabase();
  const processes = [];
  const run = (file, extra) => {
    const child = spawn('node', [file], {
      env: { ...process.env, DATABASE_URL, REDIS_URL, EVAL_MODE: '1', ANTHROPIC_API_KEY: '', GEMINI_API_KEY: '', ...env, ...extra },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    processes.push(child);
    return child;
  };
  const startServer = async (port) => {
    const child = run('apps/server/src/index.js', { PORT: String(port) });
    for (let i = 0; i < 100; i++) {
      if (await fetch(`http://localhost:${port}/api/health`).then((r) => r.ok, () => false)) return child;
      await sleep(100);
    }
    throw new Error(`server on port ${port} did not start`);
  };
  const servers = [];
  for (const port of ports) servers.push(await startServer(port));
  run('apps/worker/src/index.js');
  return { servers, startServer, stop: () => processes.forEach((p) => p.kill('SIGKILL')) };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Repeats check() until it returns something truthy.
export async function until(check, message, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await sleep(60);
  }
  throw new Error(`Timed out: ${message}`);
}

// client(base, token)('GET', '/boards/1') -> { status, data }
export function client(base, token) {
  return async (method, path, body) => {
    const response = await fetch(`${base}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
}

export async function newSession(base) {
  const { data } = await client(base)('POST', '/eval/session');
  return {
    ...data,
    path: `/boards/${data.board_id}`,
    owner: client(base, data.owner_token),
    editor: client(base, data.editor_token),
    commenter: client(base, data.commenter_token),
    viewer: client(base, data.viewer_token),
  };
}

export async function runJob(session, type, input) {
  const { data, status } = await session.editor('POST', `${session.path}/ai/jobs`, { type, input });
  if (status !== 200) throw new Error(JSON.stringify(data));
  return until(async () => {
    const { data: { job } } = await session.viewer('GET', `${session.path}/ai/jobs/${data.job.id}`);
    return ['done', 'error'].includes(job.status) && job;
  }, `job ${type}`);
}

// Runs jobs with at most 100 at the same time (macOS refuses bigger bursts of
// new connections, Linux servers do not).
export async function inParallel(jobs, limit = 100) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < jobs.length) { const i = next++; results[i] = await jobs[i](); }
  }));
  return results;
}
