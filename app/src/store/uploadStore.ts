import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { MMKV } from 'react-native-mmkv';
import { startResumableUpload, type ResumableHandle } from '../api/resumable';
import { ApiError, isCancelled } from '../api/client';
import type { UploadItem } from '../types/models';
import type { PickedFile } from '../utils/pickers';
import { generateLocalId } from '../utils/helpers';
import { useFilesStore } from './filesStore';
import { useNotificationsStore } from './notificationsStore';
import { toast } from '../ui/Toast';
import { haptic } from '../utils/haptics';
import { runInForeground, updateForegroundProgress } from '../services/foregroundTask';
import { deleteCachedCopy } from '../utils/nativeFiles';

// Upload queue.
// - One file at a time, each a resumable (tus) upload in 8 MB pieces, so a
//   dropped connection or a closed app continues where it stopped.
// - Runs inside a foreground service with a progress notification, so it keeps
//   going while the app is in the background.
// - The queue is saved on the phone; unfinished files resume the next time the
//   app opens.
// - Each file's queue id is its upload key on the server, so no retry, resume
//   or double tap can ever store a duplicate.

const storage = new MMKV({ id: 'uploads' });

export interface UploadTarget {
  folderId: number;
  folderName: string;
}

interface UploadState {
  items: UploadItem[];
  running: boolean;
  /** Queues files; with a target they go into that folder of yours. */
  add: (files: PickedFile[], target?: UploadTarget) => void;
  cancel: (id: string) => void;
  retry: (id: string) => void;
  retryAllFailed: () => void;
  clearFinished: () => void;
  /** Continues anything left unfinished last time (call when the app is on screen). */
  resumePending: () => void;
  /** Sign-out: stops everything and forgets the queue, so the next account can't inherit it. */
  reset: () => void;
}

/** Worth retrying later: no response at all, a timeout, or a temporary server error. */
export function isTransient(err: unknown): boolean {
  if (!(err instanceof ApiError) || isCancelled(err)) {
    return false;
  }
  if (/cannot fetch/i.test(err.message)) {
    return false;
  }
  const s = err.status;
  // 401 = the 12-hour session ended: it continues after the PIN is entered.
  return s === undefined || s === 401 || s === 408 || s === 429 || (s >= 500 && s !== 507);
}

function isFolderGone(err: unknown): boolean {
  return err instanceof ApiError && err.status === 400 && /folder/i.test(err.message);
}

export function uploadErrorMessage(err: unknown): string {
  if (err instanceof Error && /cannot fetch/i.test(err.message)) {
    return 'The file is no longer on this phone';
  }
  if (err instanceof ApiError) {
    if (err.status === 413) {
      return err.message || 'File is too large for the server';
    }
    if (err.status === 507) {
      return 'Server storage is full. Ask the admin to free space.';
    }
    if (err.status === undefined) {
      return 'No connection to the server. It continues when you retry or reopen the app.';
    }
    return err.message;
  }
  return 'Upload failed';
}

const handles = new Map<string, ResumableHandle>();
const cancelled = new Set<string>();
let batch = { done: 0, failed: 0, total: 0 };
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

export function cancelPendingRefresh() {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}

/** Saves what must survive a restart: unfinished and failed files, without progress noise. */
function persist() {
  const keep = useUploadStore
    .getState()
    .items.filter((i) => i.status === 'queued' || i.status === 'uploading' || i.status === 'error')
    .map(({ progress: _p, ...rest }) => rest);
  storage.set('queue', JSON.stringify(keep));
}

function restore(): UploadItem[] {
  try {
    const saved = JSON.parse(storage.getString('queue') || '[]') as Omit<UploadItem, 'progress'>[];
    // Anything that was mid-upload when the app stopped goes back in the queue.
    return saved.map((i) => ({
      ...i,
      progress: 0,
      status: i.status === 'uploading' ? 'queued' : i.status,
    }));
  } catch {
    return [];
  }
}

function patch(id: string, p: Partial<UploadItem>, save = false) {
  useUploadStore.setState((s) => ({
    items: s.items.map((i) => (i.id === id ? { ...i, ...p } : i)),
  }));
  if (save) {
    persist();
  }
}

function notifyProgress(current: UploadItem, fraction: number) {
  const { done, failed, total } = batch;
  const position = Math.min(done + failed + 1, total);
  const overall = total ? (done + failed + fraction) / total : 0;
  updateForegroundProgress(
    `Uploading ${position} of ${total} · ${Math.round(fraction * 100)}% · ${current.name}`,
    overall,
  );
}

async function uploadOne(item: UploadItem) {
  patch(item.id, { status: 'uploading', error: undefined }, true);
  let handle: ResumableHandle;
  try {
    handle = startResumableUpload(item, {
      onProgress: (fraction) => {
        patch(item.id, { progress: fraction });
        notifyProgress(item, fraction);
      },
      onUploadUrl: (url) => patch(item.id, { uploadUrl: url }, true),
    });
  } catch (err) {
    patch(item.id, { status: 'error', error: uploadErrorMessage(err) }, true);
    batch.failed++;
    return;
  }
  handles.set(item.id, handle);
  try {
    const fileId = await handle.done;
    patch(item.id, { status: 'done', progress: 1, fileId }, true);
    deleteCachedCopy(item.uri);
    batch.done++;
  } catch (err) {
    if (cancelled.has(item.id) || isCancelled(err)) {
      patch(item.id, { status: 'cancelled' }, true);
      deleteCachedCopy(item.uri);
    } else if (isFolderGone(err)) {
      // Its folder was deleted before the upload started: a retry sends it
      // to the top of My Stash instead.
      patch(
        item.id,
        {
          status: 'error',
          error: `"${item.folderName}" was deleted. Retry to upload it to My Stash.`,
          folderId: undefined,
          folderName: undefined,
          uploadUrl: undefined,
        },
        true,
      );
      batch.failed++;
    } else {
      patch(
        item.id,
        { status: 'error', error: uploadErrorMessage(err), retryable: isTransient(err) },
        true,
      );
      batch.failed++;
    }
  } finally {
    handles.delete(item.id);
    cancelled.delete(item.id);
  }
}

async function processQueue() {
  for (;;) {
    const next = useUploadStore.getState().items.find((i) => i.status === 'queued');
    if (!next) {
      break;
    }
    await uploadOne(next);
  }
  updateForegroundProgress('Upload finished', 1, true);
}

async function runQueue() {
  if (useUploadStore.getState().running) {
    return;
  }
  const queued = useUploadStore.getState().items.filter((i) => i.status === 'queued').length;
  if (!queued) {
    return;
  }
  batch = { done: 0, failed: 0, total: queued };
  useUploadStore.setState({ running: true });
  try {
    await runInForeground(processQueue);
  } finally {
    useUploadStore.setState({ running: false });
    finishBatch();
  }
}

function finishBatch() {
  const { done, failed } = batch;
  if (!done && !failed) {
    return;
  }
  if (done) {
    useFilesStore.getState().bump();
    // Thumbnails are made on the server just after upload; refresh once more
    // so new tiles show their previews.
    cancelPendingRefresh();
    refreshTimer = setTimeout(() => useFilesStore.getState().bump(), 6000);
  }
  const notify = useNotificationsStore.getState().add;
  if (failed) {
    haptic.error();
    const title = `${failed} upload${failed === 1 ? '' : 's'} failed`;
    toast.show({
      type: 'error',
      title,
      message: done
        ? `${done} uploaded. Tap Retry to try the rest again.`
        : 'Tap Retry to continue where it stopped.',
      duration: 5000,
      action: { label: 'Retry', onPress: () => useUploadStore.getState().retryAllFailed() },
    });
    notify({ type: 'error', title, body: 'Open Upload to retry. Parts already sent are kept.' });
  } else {
    haptic.success();
    const body = `${done} file${done === 1 ? '' : 's'} saved to the family cloud`;
    toast.show({ type: 'success', title: 'Upload complete', message: body, duration: 3000 });
    notify({ type: 'upload', title: 'Upload complete', body });
  }
}

export const useUploadStore: UseBoundStore<StoreApi<UploadState>> = create<UploadState>(() => ({
  items: restore(),
  running: false,

  add: (files, target) => {
    if (!files.length) {
      return;
    }
    const items: UploadItem[] = files.map((f) => ({
      id: generateLocalId(),
      uri: f.uri,
      name: f.name,
      type: f.type,
      sizeBytes: f.size,
      folderId: target?.folderId,
      folderName: target?.folderName,
      progress: 0,
      status: 'queued',
    }));
    useUploadStore.setState((s) => ({ items: [...s.items, ...items] }));
    persist();
    if (useUploadStore.getState().running) {
      // Joining a batch in progress: count them in the notification.
      batch.total += items.length;
    }
    toast.info(
      `Uploading ${files.length} file${files.length === 1 ? '' : 's'}` +
        (target ? ` to ${target.folderName}` : ''),
      'You can keep using the app or switch to another one.',
    );
    runQueue();
  },

  cancel: (id) => {
    const item = useUploadStore.getState().items.find((i) => i.id === id);
    if (!item) {
      return;
    }
    if (item.status === 'uploading') {
      cancelled.add(id);
      // Delete the partial file on the server too.
      handles
        .get(id)
        ?.abort(true)
        .catch(() => {});
    } else if (item.status === 'queued' || item.status === 'error') {
      if (item.status === 'queued' && useUploadStore.getState().running) {
        batch.total = Math.max(0, batch.total - 1);
      }
      patch(id, { status: 'cancelled' }, true);
      deleteCachedCopy(item.uri);
    }
  },

  retry: (id) => {
    // Keeps uploadUrl, so the server continues from the bytes it already has.
    patch(id, { status: 'queued', progress: 0, error: undefined, retryable: undefined }, true);
    if (useUploadStore.getState().running) {
      batch.total++;
    }
    runQueue();
  },

  retryAllFailed: () => {
    let added = 0;
    useUploadStore.setState((s) => ({
      items: s.items.map((i) => {
        if (i.status !== 'error') {
          return i;
        }
        added++;
        return { ...i, status: 'queued', progress: 0, error: undefined, retryable: undefined };
      }),
    }));
    persist();
    if (useUploadStore.getState().running) {
      batch.total += added;
    }
    runQueue();
  },

  clearFinished: () => {
    useUploadStore.setState((s) => ({
      items: s.items.filter((i) => i.status === 'queued' || i.status === 'uploading'),
    }));
    persist();
  },

  reset: () => {
    for (const [id, handle] of handles) {
      cancelled.add(id);
      handle.abort(true).catch(() => {});
    }
    useUploadStore.getState().items.forEach((i) => deleteCachedCopy(i.uri));
    useUploadStore.setState({ items: [] });
    storage.set('queue', '[]');
  },

  resumePending: () => {
    // Connection problems from last time are worth another go; real errors
    // (too large, server full, file deleted) wait for the user.
    useUploadStore.setState((s) => ({
      items: s.items.map((i) =>
        i.status === 'error' && i.retryable
          ? { ...i, status: 'queued', error: undefined, retryable: undefined }
          : i,
      ),
    }));
    persist();
    runQueue();
  },
}));
