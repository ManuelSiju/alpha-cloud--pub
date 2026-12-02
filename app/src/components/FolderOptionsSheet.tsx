import React, { useEffect, useState } from 'react';
import { FolderOpen, Link2, Pencil, Plus, Trash2 } from 'lucide-react-native';
import ActionSheet, { type SheetAction } from '../ui/ActionSheet';
import { toast } from '../ui/Toast';
import FolderNameSheet from './FolderNameSheet';
import { openUploadSheetFor } from './UploadSheet';
import { openShareLink } from './ShareLinkSheet';
import { canShareLink, type DeleteScope } from '../utils/fileActions';
import { renameFolder } from '../api/folders';
import { useFilesStore } from '../store/filesStore';
import { canManageFolder, confirmDeleteFolder, isMyFolder } from '../utils/folderActions';
import { folderSummary } from '../utils/folders';
import { haptic } from '../utils/haptics';
import type { Folder } from '../types/models';

interface FolderOptionsSheetProps {
  /** The long-pressed folder; null hides the sheet. */
  folder: Folder | null;
  onClose: () => void;
  onOpen: (folder: Folder) => void;
  /** 'family': shown in the Family Stash, where only admins make public links. */
  scope?: DeleteScope;
}

/** Long-press menu for a folder card: open, add files, rename, delete (as allowed). */
export default function FolderOptionsSheet({
  folder,
  onClose,
  onOpen,
  scope = 'personal',
}: FolderOptionsSheetProps) {
  // Kept after the menu closes so the rename sheet still knows the folder.
  const [current, setCurrent] = useState<Folder | null>(folder);
  const [renaming, setRenaming] = useState(false);
  useEffect(() => {
    if (folder) {
      setCurrent(folder);
    }
  }, [folder]);

  const actions: SheetAction[] = [];
  if (current) {
    const f = current;
    actions.push({ label: 'Open', icon: FolderOpen, onPress: () => onOpen(f) });
    if (isMyFolder(f)) {
      actions.push({
        label: 'Add files',
        icon: Plus,
        afterClose: true,
        onPress: () => openUploadSheetFor({ folderId: f.id, folderName: f.name }),
      });
    }
    if (canShareLink(f, scope)) {
      actions.push({
        label: 'Share link',
        afterClose: true,
        icon: Link2,
        onPress: () => openShareLink({ folderId: f.id }, f.name),
      });
    }
    if (canManageFolder(f)) {
      actions.push(
        { label: 'Rename', icon: Pencil, afterClose: true, onPress: () => setRenaming(true) },
        {
          label: 'Delete folder',
          icon: Trash2,
          destructive: true,
          onPress: () => confirmDeleteFolder(f),
        },
      );
    }
  }

  return (
    <>
      <ActionSheet
        visible={!!folder}
        onClose={onClose}
        title={current?.name}
        subtitle={
          current
            ? [folderSummary(current), isMyFolder(current) ? null : current.ownerName]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        actions={actions}
      />
      <FolderNameSheet
        visible={renaming}
        onClose={() => setRenaming(false)}
        title="Rename folder"
        initialName={current?.name}
        submitLabel="Save"
        onSubmit={async (name) => {
          if (!current) {
            return;
          }
          await renameFolder(current.id, name);
          haptic.success();
          useFilesStore.getState().bump();
          toast.success('Folder renamed');
        }}
      />
    </>
  );
}
