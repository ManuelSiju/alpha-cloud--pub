import { apiClient } from './client';
import type { User } from '../types/models';

export async function checkAuth(): Promise<{ user: User }> {
  const res = await apiClient.get('/auth/whoami');
  return res.data;
}

interface SessionReply {
  /** App session from the server (2 hours, renewed while the app is in use). */
  token?: string;
  expiresAt?: string;
}

export async function setupPIN(
  pin: string,
  currentPin?: string,
): Promise<{ success: boolean } & SessionReply> {
  const res = await apiClient.post('/auth/setup-pin', { pin, currentPin });
  return res.data;
}

export async function verifyPIN(
  pin: string,
): Promise<{ success: boolean; verified: boolean } & SessionReply> {
  const res = await apiClient.post('/auth/verify-pin', { pin });
  return res.data;
}
