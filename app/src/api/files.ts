import { apiClient, getServerUrl } from './client';
import type { FileItem, FileType } from '../types/models';

interface Page {
  files: FileItem[];
  total: number;
}

/**
 * The caller's files (admins see everyone's). types: one or more file types.
 * rootOnly: leave out files that are inside folders.
 */
export async function listFiles(
  types: FileType[] = [],
  page = 1,
  limit = 60,
  rootOnly = false,
): Promise<Page> {
  const res = await apiClient.get('/files', {
    params: {
      type: types.length ? types.join(',') : undefined,
      page,
      limit,
      folder: rootOnly ? 'root' : undefined,
    },
  });
  return res.data;
}

export async function getRecentFiles(limit = 20): Promise<{ files: FileItem[] }> {
  const res = await apiClient.get('/files/recent', { params: { limit } });
  return res.data;
}

export async function getFamilyStash(
  page = 1,
  limit = 50,
  uploadedBy?: number,
  rootOnly = false,
): Promise<Page> {
  const res = await apiClient.get('/files/family-stash', {
    params: { page, limit, uploadedBy, folder: rootOnly ? 'root' : undefined },
  });
  return res.data;
}

export interface SearchParams {
  q?: string;
  type?: FileType;
  owner?: 'me' | 'all';
  from?: string;
  to?: string;
  sort?: 'date' | 'name' | 'size';
  page?: number;
  limit?: number;
}

export async function searchFiles(params: SearchParams): Promise<Page> {
  const res = await apiClient.get('/files/search', { params });
  return res.data;
}

export async function getFile(fileId: number): Promise<{ file: FileItem }> {
  const res = await apiClient.get(`/files/${fileId}`);
  return res.data;
}

/**
 * Download addresses that work without the app session (signed for one file,
 * 7 days): for Android's Download Manager and for "Share" to family members.
 */
export async function getDownloadLinks(fileIds: number[]): Promise<Map<number, string>> {
  const res = await apiClient.post('/files/links', { fileIds });
  const base = getServerUrl();
  return new Map(
    (res.data.links as { id: number; path: string }[]).map((l) => [l.id, `${base}${l.path}`]),
  );
}

export function getDownloadUrl(fileId: number): string {
  return `${getServerUrl()}/files/${fileId}/download`;
}

export function getStreamUrl(fileId: number): string {
  return `${getServerUrl()}/files/${fileId}/stream`;
}

export function getThumbnailUrl(fileId: number): string {
  return `${getServerUrl()}/files/${fileId}/thumbnail`;
}

export async function deleteFile(fileId: number): Promise<void> {
  await apiClient.delete(`/files/${fileId}`);
}

// Recycle Bin (on the server). Members see their own deleted uploads; admins see all.

export interface TrashItem extends FileItem {
  deletedAt: string;
  deletedByName: string | null;
  expiresAt: string;
  daysLeft: number;
}

export async function getTrash(
  page = 1,
  limit = 60,
): Promise<{ files: TrashItem[]; total: number; keepDays: number }> {
  const res = await apiClient.get('/files/trash', { params: { page, limit } });
  return res.data;
}

export async function restoreFile(fileId: number): Promise<void> {
  await apiClient.post(`/files/${fileId}/restore`);
}

export async function deleteForever(fileId: number): Promise<void> {
  await apiClient.delete(`/files/${fileId}/permanent`);
}

export async function emptyTrash(): Promise<{ removed: number }> {
  const res = await apiClient.post('/files/trash/empty');
  return res.data;
}
