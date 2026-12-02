import React, { useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { create } from 'zustand';
import { Camera, CloudUpload, FileText, FolderPlus, Images, Video } from 'lucide-react-native';
import ActionSheet, { type SheetAction } from '../ui/ActionSheet';
import { toast } from '../ui/Toast';
import FolderNameSheet from './FolderNameSheet';
import { createFolder } from '../api/folders';
import { useFilesStore } from '../store/filesStore';
import { useUploadStore, type UploadTarget } from '../store/uploadStore';
import {
  pickDocuments,
  pickFromGallery,
  takePhotoOrVideo,
  type PickedFile,
} from '../utils/pickers';
import { haptic } from '../utils/haptics';
import type { MainStackParamList } from '../types/navigation';

// The one upload menu: the centre (+) button and every "Upload" button open
// it. Picking files starts uploading straight away; progress is in the
// notification, the toast, and "View uploads". Opened from inside a folder,
// files go into that folder and "New folder" makes a subfolder.

const useSheet = create<{
  open: boolean;
  target: UploadTarget | null;
  set: (open: boolean, target?: UploadTarget | null) => void;
}>((set) => ({
  open: false,
  target: null,
  set: (open, target) => set(open ? { open, target: target ?? null } : { open }),
}));

/** Opens the upload menu (safe to pass straight to onPress: ignores its argument). */
export const openUploadSheet = () => useSheet.getState().set(true, null);
/** Opens the upload menu for one of your folders: uploads go into it. */
export const openUploadSheetFor = (target: UploadTarget) => useSheet.getState().set(true, target);

export default function UploadSheet() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { open, target, set } = useSheet();
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);
  const add = useUploadStore((s) => s.add);
  const pending = useUploadStore(
    (s) =>
      s.items.filter(
        (i) => i.status === 'queued' || i.status === 'uploading' || i.status === 'error',
      ).length,
  );

  const run = (pick: () => Promise<PickedFile[]>) => async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      add(await pick(), target ?? undefined);
    } catch (err) {
      toast.error('Could not add files', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const actions: SheetAction[] = [
    { label: 'Camera', icon: Camera, onPress: run(() => takePhotoOrVideo('photo')) },
    { label: 'Photos & videos', icon: Images, onPress: run(pickFromGallery) },
    { label: 'Record video', icon: Video, onPress: run(() => takePhotoOrVideo('video')) },
    { label: 'Documents', icon: FileText, onPress: run(pickDocuments) },
    {
      label: target ? 'New folder inside' : 'New folder',
      icon: FolderPlus,
      afterClose: true,
      onPress: () => setNaming(true),
    },
  ];
  if (pending) {
    actions.push({
      label: `View uploads (${pending})`,
      icon: CloudUpload,
      onPress: () => navigation.navigate('Upload'),
    });
  }

  return (
    <>
      <ActionSheet
        visible={open}
        onClose={() => set(false)}
        title={target ? `Add to ${target.folderName}` : 'Upload to the family cloud'}
        subtitle={target ? 'Files go into this folder. The family sees them too.' : undefined}
        actions={actions}
      />
      <FolderNameSheet
        visible={naming}
        onClose={() => setNaming(false)}
        title={target ? `New folder in ${target.folderName}` : 'New folder'}
        subtitle="Shown in My Stash, and to the family in the Family Stash."
        submitLabel="Create"
        onSubmit={async (name) => {
          const folder = await createFolder(name, target?.folderId);
          haptic.success();
          useFilesStore.getState().bump();
          toast.success(`Folder "${folder.name}" created`, 'Tap + inside it to add files.');
          navigation.navigate('Folder', { folderId: folder.id, name: folder.name });
        }}
      />
    </>
  );
}
