import { Router } from 'express';
import { nanoid } from 'nanoid';
import { q } from '../db.js';
import { checkPassword, createUser, getUserByEmail, hashPassword, requireUser, signToken } from '../auth.js';
import { HttpError, now, route } from './helpers.js';

export const authRoutes = Router();

authRoutes.post('/auth/register', route(async (req, res) => {
  const { email, name, password } = req.body;
  if (!email || !password || !String(name || '').trim()) throw new HttpError(400, 'missing_fields');
  if (!/^\S+@\S+\.\S+$/.test(String(email).trim())) throw new HttpError(400, 'invalid_email');
  if (String(password).length < 6) throw new HttpError(400, 'password_too_short');
  if (await getUserByEmail(email)) throw new HttpError(409, 'email_exists');

  const user = await createUser({ email, name, passwordHash: await hashPassword(String(password)) });
  await createWorkspace(`${user.name}'s workspace`, user.id); // everybody starts with one
  res.json({ token: signToken(user), user });
}));

authRoutes.post('/auth/login', route(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) throw new HttpError(400, 'missing_fields');
  const row = await getUserByEmail(email);
  if (!row || !(await checkPassword(String(password), row.password_hash))) {
    throw new HttpError(401, 'invalid_credentials');
  }
  const { password_hash, ...user } = row;
  res.json({ token: signToken(user), user });
}));

authRoutes.get('/auth/me', requireUser, (req, res) => res.json({ user: req.user }));

export async function createWorkspace(name, ownerId) {
  const id = nanoid();
  await q('INSERT INTO workspaces (id, name, owner_id, created_at) VALUES ($1,$2,$3,$4)', [id, name, ownerId, now()]);
  await q('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,$3)', [id, ownerId, 'owner']);
  return { id, name, owner_id: ownerId, my_role: 'owner' };
}
