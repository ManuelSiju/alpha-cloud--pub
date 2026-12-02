import { apiClient } from './client';
import type { ShareLink } from '../types/models';

// Public share links: opened in any browser (no Tailscale, no app) with a
// 6-digit PIN, for 15 minutes to 2 hours.

export const SHARE_DURATIONS = [15, 30, 60, 120] as const;
export type ShareMinutes = (typeof SHARE_DURATIONS)[number];

/** What to put in a link: some files, or a folder (with its subfolders). */
export type ShareTarget = { fileIds: number[] } | { folderId: number };

export interface CreatedShare {
  share: ShareLink;
  url: string;
  /** Shown once: the server keeps only a hash. */
  pin: string;
}

export async function createShare(
  target: ShareTarget,
  minutes: ShareMinutes,
): Promise<CreatedShare> {
  // Big folders are encrypted before the link is returned.
  const res = await apiClient.post('/shares', { ...target, minutes }, { timeout: 10 * 60_000 });
  return res.data;
}

/** Your links; admins with all=true get everyone's. Active links first. */
export async function listShares(all = false): Promise<ShareLink[]> {
  const res = await apiClient.get('/shares', { params: { scope: all ? 'all' : 'mine' } });
  return res.data.shares;
}

export async function withdrawShare(id: number): Promise<ShareLink> {
  const res = await apiClient.delete(`/shares/${id}`);
  return res.data.share;
}
