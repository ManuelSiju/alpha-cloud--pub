import { Alert } from 'react-native';
import { deleteFolder, moveFiles } from '../api/folders';
import { ApiError } from '../api/client';
import { useAuthStore } from '../store/authStore';
import { useFilesStore } from '../store/filesStore';
import { toast } from '../ui/Toast';
import { haptic } from './haptics';
import type { FileItem, Folder } from '../types/models';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

/** Only the uploader can file their uploads into folders. */
export function ownFiles(files: FileItem[]): FileItem[] {
  const me = useAuthStore.getState().user?.id;
  return files.filter((f) => f.uploadedBy === me);
}

/** The owner or an admin may rename or delete a folder. */
export function canManageFolder(folder: Pick<Folder, 'ownerId'>): boolean {
  const user = useAuthStore.getState().user;
  return !!user && (user.role === 'admin' || folder.ownerId === user.id);
}

export function isMyFolder(folder: Pick<Folder, 'ownerId'>): boolean {
  return folder.ownerId === useAuthStore.getState().user?.id;
}

/**
 * Moves the user's own files into a folder (null: back to the top of My
 * Stash), with an Undo that puts each file back where it was.
 */
export async function moveToFolder(
  files: FileItem[],
  folder: Pick<Folder, 'id' | 'name'> | null,
): Promise<boolean> {
  const mine = ownFiles(files);
  if (!mine.length) {
    toast.error('Nothing to move', 'You can only move files you uploaded.');
    return false;
  }
  const before = new Map<number | null, number[]>();
  for (const f of mine) {
    const from = f.folderId ?? null;
    before.set(from, [...(before.get(from) || []), f.id]);
  }
  try {
    await moveFiles(
      mine.map((f) => f.id),
      folder ? folder.id : null,
    );
  } catch (err) {
    haptic.error();
    toast.error('Could not move', errorText(err, 'Check your connection and try again.'));
    return false;
  }
  haptic.success();
  useFilesStore.getState().bump();
  const n = mine.length;
  const skipped = files.length - n;
  toast.show({
    type: 'success',
    title: `${n === 1 ? 'Moved' : `${n} items moved`} to ${folder ? folder.name : 'My Stash'}`,
    message: skipped ? `${skipped} uploaded by others stayed where they were.` : undefined,
    action: {
      label: 'Undo',
      onPress: async () => {
        try {
          for (const [from, ids] of before) {
            await moveFiles(ids, from);
          }
          toast.success('Moved back');
        } catch (err) {
          toast.error('Could not undo', errorText(err, 'Try moving them again.'));
        }
        useFilesStore.getState().bump();
      },
    },
  });
  return true;
}

/** Confirms, then deletes the folder; its files go to the Recycle Bin. */
export function confirmDeleteFolder(folder: Folder, onDeleted?: () => void) {
  const parts = [
    folder.fileCount ? plural(folder.fileCount, 'file') : '',
    folder.folderCount ? plural(folder.folderCount, 'folder') : '',
  ].filter(Boolean);
  const detail = parts.length
    ? `The ${parts.join(
        ' and ',
      )} inside go too. Files move to the Recycle Bin and can be restored to My Stash for 30 days.`
    : 'The folder is empty.';
  Alert.alert(`Delete "${folder.name}"?`, detail, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Delete',
      style: 'destructive',
      onPress: async () => {
        try {
          const res = await deleteFolder(folder.id);
          haptic.success();
          useFilesStore.getState().bump();
          toast.success(
            'Folder deleted',
            res.files ? `${plural(res.files, 'file')} moved to the Recycle Bin` : undefined,
          );
          onDeleted?.();
        } catch (err) {
          haptic.error();
          toast.error('Could not delete the folder', errorText(err, 'Try again.'));
        }
      },
    },
  ]);
}
