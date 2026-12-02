import { apiClient } from './client';
import type { ActivityItem, AdminUser, FamilyMember, User } from '../types/models';

export async function getFamily(): Promise<{ members: FamilyMember[] }> {
  const res = await apiClient.get('/users/family');
  return res.data;
}

export async function updateMyName(name: string): Promise<{ user: User }> {
  const res = await apiClient.patch('/auth/me', { name });
  return res.data;
}

export interface ActivityQuery {
  member?: number;
  action?: 'upload' | 'delete' | 'download' | 'share_create';
  days?: number;
  q?: string;
  page?: number;
  limit?: number;
}

export async function getActivity(
  query: ActivityQuery,
): Promise<{ items: ActivityItem[]; total: number }> {
  const res = await apiClient.get('/activity', { params: query });
  return res.data;
}

// Admin only.
export async function getUsers(): Promise<{ users: AdminUser[] }> {
  const res = await apiClient.get('/users');
  return res.data;
}

export async function updateUser(
  id: number,
  patch: { role?: 'user' | 'admin'; storage_quota_gb?: number; name?: string },
): Promise<void> {
  await apiClient.put(`/users/${id}`, patch);
}

/** Admin: ends every session of this user; their phones ask for the PIN again. */
export async function signOutAllDevices(id: number): Promise<void> {
  await apiClient.post(`/users/${id}/sign-out-all`);
}

export async function resetUserPin(id: number): Promise<void> {
  await apiClient.post(`/users/${id}/reset-pin`);
}
