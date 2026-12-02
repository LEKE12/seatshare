import 'server-only';
import { createHmac } from 'node:crypto';

export function isValidNin(nin: string): boolean {
  return /^\d{11}$/.test(nin);
}

export function hashNin(nin: string, secret: string): string {
  return createHmac('sha256', secret).update(nin).digest('hex');
}
