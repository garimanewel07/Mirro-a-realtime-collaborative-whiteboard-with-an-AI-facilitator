// Reads the settings from .env (project root) once, in one place.
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../../.env') });

const isOn = (value) => value === '1' || value === 'true';

export const PORT = Number(process.env.PORT || 3001);
export const DATABASE_URL = process.env.DATABASE_URL || 'postgres://mirro:mirro@localhost:5433/mirro';
export const DATABASE_SSL = isOn(process.env.DATABASE_SSL);
export const REDIS_URL = process.env.REDIS_URL || '';
export const EVAL_MODE = isOn(process.env.EVAL_MODE);
export const JWT_SECRET = process.env.JWT_SECRET || 'mirro-dev-secret-change-me';

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('Set JWT_SECRET before running in production');
}
