import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { EVAL_MODE, PORT, REDIS_URL } from './env.js';
import { initDb } from './db.js';
import { attachWebSocket } from './socket.js';
import { saveEverything } from './live-boards.js';
import { startAiJobLoop } from './ai-jobs.js';
import { authRoutes } from './routes/auth.js';
import { workspaceRoutes } from './routes/workspaces.js';
import { boardRoutes } from './routes/boards.js';
import { objectRoutes } from './routes/objects.js';
import { commentRoutes } from './routes/comments.js';
import { versionRoutes } from './routes/versions.js';
import { aiRoutes } from './routes/ai.js';
import { evalRoutes } from './routes/eval.js';

const app = express();
app.use(cors());
app.use(compression());
app.use(express.json({ limit: '2mb' }));
app.use((req, _res, next) => { req.body ??= {}; next(); });

app.get('/api/health', (_req, res) => res.json({ ok: true, eval: EVAL_MODE }));
app.use('/api', authRoutes, workspaceRoutes, boardRoutes, objectRoutes, commentRoutes, versionRoutes, aiRoutes);
if (EVAL_MODE) app.use('/api', evalRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));

// In production this server also serves the built web client.
const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
if (fs.existsSync(webDist)) {
  app.use('/assets', express.static(path.join(webDist, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(webDist));
  app.get('*', (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

// All errors end up here. Only our own HttpErrors show their message.
app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'internal_error' : err.message });
});

await initDb();
const server = http.createServer(app);
attachWebSocket(server);
startAiJobLoop();
// 1024 = how many new connections may wait when many users arrive at once
server.listen({ port: PORT, backlog: 1024 }, () => {
  console.log(`Mirro server on http://localhost:${PORT} (eval hooks ${EVAL_MODE ? 'on' : 'off'}, redis ${REDIS_URL ? 'on' : 'off'})`);
  process.send?.({ type: 'ready' });
});
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the existing server or set PORT to a different value.`);
  } else {
    console.error('Server failed to listen', err);
  }
  process.exit(1);
});

// Finish writing before the process stops (for example during a deploy).
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    server.close();
    setTimeout(() => process.exit(1), 8000).unref();
    await saveEverything();
    process.exit(0);
  });
}
