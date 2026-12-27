import { nanoid } from 'nanoid';
import { DEFAULTS } from '@mirro/shared';

export function newObject(type, fields = {}) {
  return { id: nanoid(), type, x: 0, y: 0, ...DEFAULTS[type], text: '', createdAt: new Date().toISOString(), ...fields };
}
