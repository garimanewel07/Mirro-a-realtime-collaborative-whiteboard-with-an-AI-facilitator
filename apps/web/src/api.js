// Talking to the REST API, and remembering who is signed in.
// A session opened with ?token=... lives in sessionStorage, so every browser
// tab can be a different user. A normal login lives in localStorage.

function read(key) {
  try { return sessionStorage.getItem(key) || localStorage.getItem(key); } catch { return null; }
}
function write(storage, key, value) {
  try { storage.setItem(key, value); } catch { /* private mode */ }
}

export const getToken = () => read('mirro_token') || '';
export function getUser() {
  try { return JSON.parse(read('mirro_user')); } catch { return null; }
}

export function saveSession({ token, user }, storage = localStorage) {
  write(storage, 'mirro_token', token);
  write(storage, 'mirro_user', JSON.stringify(user));
}

export function clearSession() {
  for (const storage of [localStorage, sessionStorage]) {
    storage.removeItem('mirro_token');
    storage.removeItem('mirro_user');
  }
}

const MESSAGES = {
  invalid_credentials: 'Wrong email or password.',
  email_exists: 'There is already an account with this email.',
  password_too_short: 'The password needs at least 6 characters.',
  invalid_email: 'That email address does not look right.',
  user_not_found: 'Nobody has signed up with that email yet. Send them the share link instead.',
  invalid_share_link: 'This share link is no longer valid. Ask the owner for a new one.',
  forbidden: 'You do not have permission to do that.',
  board_not_found: 'This board does not exist or was deleted.',
  too_many_ai_jobs: 'Several AI jobs are already running on this board. Try again in a moment.',
  cannot_change_creator: 'The person who created this always stays owner.',
};

// Sends a GET request, or uses the answer index.html already asked for (once).
function get(path, token) {
  const early = window.earlyAnswers;
  if (early?.token === token && early[path]) {
    const answer = early[path];
    delete early[path];
    return answer;
  }
  return fetch(`/api${path}`, { headers: { Authorization: `Bearer ${token}` } });
}

// Who does this token belong to? null when it is not valid.
export async function getUserOf(token) {
  const response = await get('/auth/me', token);
  return response.ok ? (await response.json()).user : null;
}

// The whole board as one compressed CRDT update, or null when that fails
// (the WebSocket delivers the board too, just a little later).
export async function getBoardState(boardId) {
  try {
    const response = await get(`/boards/${boardId}/state`, getToken());
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

// api('/boards/123') or api('/boards/123', 'POST', { ... })
export async function api(path, method = 'GET', body) {
  let response;
  try {
    response = method === 'GET' ? await get(path, getToken()) : await fetch(`/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error('You are offline.'), { offline: true });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const code = data?.error || `http_${response.status}`;
    // A proxy answering 502/503/504 means the server is unreachable.
    throw Object.assign(new Error(MESSAGES[code] || `Something went wrong (${code}).`), {
      status: response.status, code, offline: response.status >= 502,
    });
  }
  return data;
}
