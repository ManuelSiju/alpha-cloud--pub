import { Alert, Linking, PermissionsAndroid, Platform, Share } from 'react-native';
import { enqueueDownload, hasNativeDownloads } from './nativeFiles';
import { getDownloadLinks, restoreFile } from '../api/files';
import { useAuthStore, withoutAutoLock } from '../store/authStore';
import { useDownloadsStore } from '../store/downloadsStore';
import { useFilesStore } from '../store/filesStore';
import { toast } from '../ui/Toast';
import { haptic } from './haptics';
import type { FileItem } from '../types/models';

/**
 * Where a file is being shown. "personal": your own Photos and Files.
 * "family": the shared Family Stash and anything listing everyone's files
 * (Search, People, Recent Downloads).
 */
export type DeleteScope = 'personal' | 'family';

/**
 * Delete rules: admins can delete anything anywhere. Everyone else can delete
 * their own uploads from their personal views only; the Family Stash is
 * admin-managed.
 */
export function canDelete(
  file: Pick<FileItem, 'uploadedBy'>,
  scope: DeleteScope = 'personal',
): boolean {
  const user = useAuthStore.getState().user;
  if (!user) {
    return false;
  }
  if (user.role === 'admin') {
    return true;
  }
  return scope === 'personal' && file.uploadedBy === user.id;
}

/** Android 9 and older need permission to write to the Downloads folder. */
async function canWriteDownloads(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) >= 29) {
    return true;
  }
  const result = await withoutAutoLock(() =>
    PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE),
  );
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

/**
 * Downloads through Android's Download Manager: a system progress
 * notification, keeps going if the app is closed, saved to
 * Downloads/Alpha Cloud. Falls back to the browser if that isn't available.
 */
export async function downloadFile(file: FileItem) {
  try {
    const url = (await getDownloadLinks([file.id])).get(file.id)!;
    if (hasNativeDownloads && (await canWriteDownloads())) {
      await enqueueDownload(url, file.originalName, file.mimeType || 'application/octet-stream');
      toast.success('Download started', 'Saving to Downloads/Alpha Cloud. See the notification.');
    } else {
      await Linking.openURL(url);
    }
    useDownloadsStore.getState().record(file);
  } catch {
    toast.error('Could not start the download');
  }
}

/** Downloads several files; each gets its own system notification. */
export async function downloadFiles(files: FileItem[]) {
  for (const f of files) {
    await downloadFile(f);
  }
}

/** Shares links; they open for anyone on the family's Tailscale network. */
export async function shareFiles(files: FileItem[]) {
  if (!files.length) {
    return;
  }
  try {
    const links = await getDownloadLinks(files.map((f) => f.id));
    const message = files.map((f) => `${f.originalName}\n${links.get(f.id)}`).join('\n\n');
    await withoutAutoLock(() =>
      Share.share({
        message,
        title: files.length === 1 ? files[0].originalName : `${files.length} files`,
      }),
    );
  } catch {
    toast.error('Could not open the share sheet');
  }
}

/** Confirms, deletes the ones this user may delete, and reports the outcome. */
export function confirmDelete(
  files: FileItem[],
  onDone?: () => void,
  scope: DeleteScope = 'personal',
) {
  const allowed = files.filter((f) => canDelete(f, scope));
  const skipped = files.length - allowed.length;
  if (!allowed.length) {
    Alert.alert(
      'Cannot delete',
      scope === 'family'
        ? 'Only an admin can delete from the Family Stash. You can delete your own uploads from Photos or Files.'
        : 'You can only delete files you uploaded.',
    );
    return;
  }
  const n = allowed.length;
  const what = n === 1 ? `"${allowed[0].originalName}"` : `${n} items`;
  Alert.alert(
    `Delete ${what}?`,
    'It moves to the Recycle Bin (Menu → Recycle Bin) and can be restored for 30 days.' +
      (skipped
        ? `\n\n${skipped} item${skipped === 1 ? '' : 's'} uploaded by others will be kept.`
        : ''),
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const ids = allowed.map((f) => f.id);
          const { deleted, error } = await useFilesStore.getState().deleteFiles(ids);
          if (deleted === n) {
            haptic.success();
            toast.show({
              type: 'success',
              title: `${n === 1 ? 'Moved' : `${n} items moved`} to the Recycle Bin`,
              duration: 5000,
              action: {
                label: 'Undo',
                onPress: async () => {
                  for (const id of ids) {
                    await restoreFile(id).catch(() => {});
                  }
                  useFilesStore.getState().bump();
                  toast.success('Restored');
                },
              },
            });
          } else {
            haptic.error();
            toast.error(`Deleted ${deleted} of ${n}`, error);
          }
          onDone?.();
        },
      },
    ],
  );
}

/**
 * Public share links follow the delete rules: admins can link anything;
 * members link their own uploads from their personal views only (the Family
 * Stash is admin-managed).
 */
export function canShareLink(
  owner: { uploadedBy?: number; ownerId?: number },
  scope: DeleteScope = 'personal',
): boolean {
  const user = useAuthStore.getState().user;
  if (!user) {
    return false;
  }
  if (user.role === 'admin') {
    return true;
  }
  return scope === 'personal' && (owner.uploadedBy ?? owner.ownerId) === user.id;
}
