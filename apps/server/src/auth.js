import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { nanoid } from 'nanoid';
import { qOne, q } from './db.js';
import { JWT_SECRET } from './env.js';

export const hashPassword = (password) => bcrypt.hash(password, 10);
export const checkPassword = (password, hash) => bcrypt.compare(password, hash);

export function signToken(user) {
  return jwt.sign({ sub: user.id }, JWT_SECRET, { expiresIn: '30d' });
}

// token -> user row, or null when the token is missing, expired or forged
export async function getUserFromToken(token) {
  let payload;
  try {
    payload = jwt.verify(String(token || ''), JWT_SECRET);
  } catch {
    return null;
  }
  return qOne('SELECT id, email, name, created_at FROM users WHERE id = $1', [payload.sub]);
}

export function getUserByEmail(email) {
  return qOne('SELECT * FROM users WHERE email = $1', [String(email).trim().toLowerCase()]);
}

export async function createUser({ email, name, passwordHash }) {
  const user = {
    id: nanoid(),
    email: String(email).trim().toLowerCase(),
    name: String(name).trim(),
    created_at: new Date().toISOString(),
  };
  await q('INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1,$2,$3,$4,$5)',
    [user.id, user.email, user.name, passwordHash, user.created_at]);
  return user;
}

// Express middleware: puts the signed-in user on req.user or answers 401.
export async function requireUser(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'missing_token' });
    req.user = await getUserFromToken(token);
    if (!req.user) return res.status(401).json({ error: 'invalid_token' });
    next();
  } catch (err) {
    next(err);
  }
}
