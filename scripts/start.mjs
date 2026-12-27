// Runs the server and the AI worker together: one command for local use and
// for hosts that only give you a single container.
import { spawn } from 'child_process';

const children = [];
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  children.forEach((child) => child.kill('SIGTERM'));
  process.exitCode = code;
}

function watch(child, file) {
  child.on('error', (err) => {
    console.error(`Could not start ${file}: ${err.message}`);
    stop(1);
  });
  child.on('exit', (code) => stop(code ?? 1)); // if one dies, let the host restart both
}

const serverFile = 'apps/server/src/index.js';
const server = spawn(process.execPath, [serverFile], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
children.push(server);
watch(server, serverFile);

server.on('message', (message) => {
  if (message?.type !== 'ready' || stopping) return;
  server.disconnect();

  const workerFile = 'apps/worker/src/index.js';
  const worker = spawn(process.execPath, [workerFile], { stdio: 'inherit' });
  children.push(worker);
  watch(worker, workerFile);
});

process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
