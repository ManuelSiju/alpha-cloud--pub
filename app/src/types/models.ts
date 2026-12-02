export interface User {
  id: number;
  email: string;
  name: string;
  role: 'user' | 'admin';
  storageQuotaGb: number;
  storageUsedBytes: number;
  hasPIN: boolean;
  createdAt: string;
  lastSeen: string;
  /** Real capacity of the server's drives (missing on older servers). */
  serverStorage?: ServerStorage;
}

export interface ServerStorage {
  totalBytes: number;
  freeBytes: number;
  drives: {
    /** 'hot' (new files) or 'cold' (archive); older servers sent 'SSD' / 'HDD'. */
    name: string;
    totalBytes: number;
    freeBytes: number;
    /** From the server: 'warning' at 90% in use, 'full' at 95% (uploads refused). */
    level?: 'ok' | 'warning' | 'full';
  }[];
  /** Two storage paths configured, but both on one filesystem (second disk not mounted). */
  coldSeparate?: boolean;
  /** One storage path: nothing is archived, one drive is shown. */
  singlePath?: boolean;
  tiering?: boolean;
}

export type FileType = 'photo' | 'video' | 'document' | 'audio';

export interface FamilyMember {
  id: number;
  name: string;
  initials: string;
  fileCount: number;
}

export interface AdminUser {
  id: number;
  email: string;
  name: string;
  role: 'user' | 'admin';
  storageQuotaGb: number;
  createdAt: string;
  lastSeen: string | null;
}

export interface ActivityItem {
  id: number;
  timestamp: string;
  action: string;
  actor: { id: number; name: string; email?: string } | null;
  file: { id: number; name: string; sizeBytes: number | null; fileType: FileType | null } | null;
  metadata: Record<string, unknown>;
  /** For link entries: whether the link still works (admins can withdraw it from the log). */
  share?: { id: number; createdBy: number | null; status: ShareStatus; expiresAt: string } | null;
  /** For "Disk plugged in" entries: is that disk still connected? */
  disk?: { id: string; model: string | null; connected: boolean } | null;
}

export type ShareStatus = 'active' | 'expired' | 'withdrawn';

/** A public share link (opened in a browser with a 6-digit PIN). */
export interface ShareLink {
  id: number;
  title: string;
  kind: 'files' | 'folder';
  folderId: number | null;
  fileCount: number;
  totalBytes: number;
  minutes: number;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
  expiresAt: string;
  withdrawnAt: string | null;
  withdrawnByName: string | null;
  /** Times someone entered the right PIN. */
  opens: number;
  status: ShareStatus;
}

/** Live server figures for the Admin Panel. */
export interface SystemInfo {
  disks: ServerStorage;
  memory: { totalBytes: number; availableBytes: number; usedBytes: number };
  cpu: { model: string; cores: number; usagePercent: number; loadAverage: number[] };
  uptimeSeconds: number;
  hostname: string;
  /** SMART health of the disks behind storage (missing on older servers). */
  smart?: {
    available: boolean;
    disks: { name: string; device: string; model: string; passed: boolean | null }[];
    failing: string[];
  };
  backup?: import('../api/disks').BackupSummary;
}

export interface FileItem {
  id: number;
  filename: string;
  originalName: string;
  fileType: FileType;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: number;
  uploaderName?: string;
  uploadedAt: string;
  storageLocation: 'hot' | 'cold';
  thumbnailPath?: string;
  metadata?: Record<string, unknown>;
  /** The folder it sits in; null at the top of a stash. */
  folderId?: number | null;
}

/** A folder a family member made in My Stash; the family sees it too. */
export interface Folder {
  id: number;
  name: string;
  ownerId: number;
  ownerName: string | null;
  parentId: number | null;
  /** Files directly inside (not counting subfolders). */
  fileCount: number;
  folderCount: number;
  sizeBytes: number;
  /** Up to 3 newest photos/videos, for the cover. */
  coverFileIds: number[];
  createdAt: string;
  updatedAt: string;
}

/** A face group found by the server's face recognition. */
export interface Person {
  personId: number;
  name: string | null;
  hidden: boolean;
  /** Linked to the signed-in user ("This is me"). */
  isMe: boolean;
  /** Linked to some family member's account. */
  linked: boolean;
  photoCount: number;
  /** Face used for the round close-up. */
  coverFaceId: number | null;
}

export interface PersonPhoto {
  faceId: number;
  fileId: number;
  originalName: string;
  fileType: FileType;
}

export interface Torrent {
  id: number;
  hash: string;
  name: string;
  status: 'downloading' | 'completed' | 'paused' | 'error';
  progress: number;
  sizeBytes: number;
  downloadRate: number;
  uploadRate: number;
  savePath: string;
  addedBy: number;
  addedByName?: string;
  addedAt: string;
  completedAt?: string;
}

export interface StorageStats {
  /** The signed-in user's own file counts. */
  mine?: { photos: number; videos: number; documents: number };
  photos: number;
  videos: number;
  documents: number;
  totalFiles: number;
  totalSizeBytes: number;
  hotUsedBytes: number;
  coldUsedBytes: number;
  disks?: ServerStorage;
}

export interface UploadItem {
  id: string;
  uri: string;
  name: string;
  type: string;
  sizeBytes?: number;
  /** 0..1 */
  progress: number;
  status: 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';
  error?: string;
  fileId?: number;
  /** Upload into this folder (one of the user's own). */
  folderId?: number;
  folderName?: string;
  /** Server address of the resumable upload; lets it continue after a restart. */
  uploadUrl?: string;
  /** The last error was a connection problem, so it resumes automatically next time. */
  retryable?: boolean;
}
