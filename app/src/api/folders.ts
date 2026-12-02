import { apiClient } from './client';
import type { FileItem, Folder } from '../types/models';

// Folders: made in My Stash by their owner, visible to the whole family.

export interface FolderDetail {
  folder: Folder;
  /** Top level first, ending with this folder. */
  path: { id: number; name: string }[];
  folders: Folder[];
  /** The caller owns it: may add files and subfolders. */
  canEdit: boolean;
  /** Owner or admin: may rename and delete. */
  canManage: boolean;
}

/** Top-level folders: your own ('mine') or the family's (optionally one member's). */
export async function listFolders(
  scope: 'mine' | 'family' = 'mine',
  ownerId?: number,
): Promise<Folder[]> {
  const res = await apiClient.get('/folders', { params: { scope, ownerId } });
  return res.data.folders;
}

/** Every folder you own, at any level (for "Move to folder"). */
export async function listMyFolderTree(): Promise<Folder[]> {
  const res = await apiClient.get('/folders', { params: { scope: 'tree' } });
  return res.data.folders;
}

export async function getFolder(id: number): Promise<FolderDetail> {
  const res = await apiClient.get(`/folders/${id}`);
  return res.data;
}

export async function getFolderFiles(
  id: number,
  page = 1,
  limit = 60,
): Promise<{ files: FileItem[]; total: number }> {
  const res = await apiClient.get(`/folders/${id}/files`, { params: { page, limit } });
  return res.data;
}

export async function createFolder(name: string, parentId?: number | null): Promise<Folder> {
  const res = await apiClient.post('/folders', { name, parentId: parentId ?? undefined });
  return res.data.folder;
}

export async function renameFolder(id: number, name: string): Promise<Folder> {
  const res = await apiClient.patch(`/folders/${id}`, { name });
  return res.data.folder;
}

export async function deleteFolder(id: number): Promise<{ files: number; folders: number }> {
  const res = await apiClient.delete(`/folders/${id}`);
  return res.data;
}

/** Moves your own files into one of your folders, or (null) back to the top of My Stash. */
export async function moveFiles(fileIds: number[], folderId: number | null): Promise<number> {
  const res = await apiClient.post('/files/move', { fileIds, folderId });
  return res.data.moved;
}
