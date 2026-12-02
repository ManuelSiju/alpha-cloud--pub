import { apiClient, getServerUrl } from './client';

// Plug-in disks on the server: everyone can browse, import from and safely
// unplug them; admins can back up to them and format them.

export interface BackupRun {
  diskId: string;
  diskModel: string | null;
  status: 'running' | 'complete' | 'nothing_new' | 'stopped';
  reason: string | null;
  filesCopied: number;
  bytesCopied: number;
  startedAt: string;
  finishedAt: string | null;
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
  ageDays: number | null;
}

export interface BackupSummary {
  last: BackupRun | null;
  lastSuccessful: BackupRun | null;
  /** Set when there's no backup or the last one is older than 14 days. */
  reminder: string | null;
}

export interface Disk {
  id: string;
  model: string;
  label: string;
  fstype: string;
  sizeBytes: number;
  totalBytes: number | null;
  freeBytes: number | null;
  canLock: boolean;
  /** "This disk can't lock files; nothing will be deleted from it" (NTFS/exFAT). */
  lockNote: string | null;
  mountedAt: string;
  readOnly: boolean;
  /** e.g. "Mom is importing (12/40)" */
  busy: string | null;
  /** The running backup or import (older servers don't send it). */
  progress?: DiskProgress | null;
  usedBy: string[];
  lastBackup: BackupRun | null;
  actions: { browse: boolean; backup: boolean; eject: boolean; format: boolean };
}

export interface DiskProgress {
  kind: 'backup' | 'import' | string;
  by: string | null;
  done: number;
  total: number;
  /** Backups: files written so far. */
  copied: number | null;
}

export interface DiskEntry {
  name: string;
  path: string;
  type: 'folder' | 'file';
  size: number | null;
  modifiedAt: string;
  media: boolean;
  /** Has a JPEG preview (pictures, HEIC included). */
  image: boolean;
  /** Has a preview frame. Older servers don't send it. */
  video?: boolean;
}

export async function listDisks(): Promise<{ disks: Disk[]; backup: BackupSummary }> {
  const res = await apiClient.get('/disks');
  return res.data;
}

export async function browseDisk(
  id: string,
  path = '',
  page = 1,
): Promise<{ path: string; entries: DiskEntry[]; total: number }> {
  const res = await apiClient.get(`/disks/${id}/browse`, { params: { path, page, limit: 100 } });
  return res.data;
}

/** Which files are already in the cloud (by content). */
export async function checkInCloud(id: string, paths: string[]): Promise<Record<string, boolean>> {
  const res = await apiClient.post(`/disks/${id}/check`, { paths }, { timeout: 120_000 });
  return res.data.inCloud;
}

/** JPEG preview: 'tile' (512 px) for grids, 'view' (1600 px) for the full-screen viewer. */
export function diskThumbUrl(id: string, path: string, size: 'tile' | 'view' = 'tile'): string {
  return `${getServerUrl()}/disks/${id}/thumb?path=${encodeURIComponent(path)}&size=${size}`;
}

/** Signed links (one day) for Android's Download Manager. */
export async function diskDownloadLinks(id: string, paths: string[]): Promise<Map<string, string>> {
  const res = await apiClient.post(`/disks/${id}/links`, { paths });
  const base = getServerUrl();
  return new Map(
    (res.data.links as { path: string; url: string }[]).map((l) => [l.path, `${base}${l.url}`]),
  );
}

export async function importFromDisk(
  id: string,
  paths: string[],
): Promise<{ total: number; folderId: number; folderName: string }> {
  const res = await apiClient.post(`/disks/${id}/import`, { paths }, { timeout: 120_000 });
  return res.data;
}

export async function backupToDisk(id: string): Promise<{ files: number }> {
  const res = await apiClient.post(`/disks/${id}/backup`);
  return res.data;
}

export async function ejectDisk(id: string): Promise<{ waiting: boolean; message: string }> {
  const res = await apiClient.post(`/disks/${id}/eject`, undefined, { timeout: 120_000 });
  return res.data;
}

export async function formatDisk(id: string, fstype: 'ext4' | 'exfat', confirm: string) {
  const res = await apiClient.post(
    `/disks/${id}/format`,
    { fstype, confirm },
    { timeout: 1_900_000 },
  );
  return res.data;
}
