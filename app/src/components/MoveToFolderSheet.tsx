import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  Check,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  type LucideIcon,
} from 'lucide-react-native';
import ActionSheet from '../ui/ActionSheet';
import Text from '../ui/Text';
import FolderNameSheet from './FolderNameSheet';
import { createFolder, listMyFolderTree } from '../api/folders';
import { moveToFolder, ownFiles } from '../utils/folderActions';
import { folderPaths, folderSummary } from '../utils/folders';
import { DURATION } from '../utils/motion';
import { spacing, useTokens, withAlpha } from '../theme';
import type { FileItem, Folder } from '../types/models';

interface MoveToFolderSheetProps {
  visible: boolean;
  onClose: () => void;
  files: FileItem[];
  /** Called after a successful move (e.g. to clear the selection). */
  onMoved?: () => void;
}

interface PickRowProps {
  icon: LucideIcon;
  label: string;
  detail?: string;
  depth?: number;
  disabled?: boolean;
  accent?: boolean;
  onPress: () => void;
}

function Row({ icon: Icon, label, detail, depth = 0, disabled, accent, onPress }: PickRowProps) {
  const t = useTokens();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.row,
        { paddingLeft: spacing.xl + depth * spacing.lg },
        pressed && { backgroundColor: t.surfaceAlt },
      ]}
    >
      <View style={[styles.icon, { backgroundColor: withAlpha(t.accent, 0.12) }]}>
        <Icon size={18} color={t.accent} />
      </View>
      <View style={styles.flex}>
        <Text
          variant="body"
          weight="500"
          numberOfLines={1}
          color={accent ? t.accent : disabled ? t.textMuted : t.textPrimary}
        >
          {label}
        </Text>
        {detail ? (
          <Text variant="tiny" color={t.textMuted} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      {disabled ? <Check size={18} color={t.textMuted} /> : null}
    </Pressable>
  );
}

/** Pick one of your folders (or make a new one) to move the selected files into. */
export default function MoveToFolderSheet({
  visible,
  onClose,
  files,
  onMoved,
}: MoveToFolderSheetProps) {
  const t = useTokens();
  const { height } = useWindowDimensions();
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [error, setError] = useState(false);
  const [naming, setNaming] = useState(false);
  const mine = ownFiles(files);
  // Where the files are now: one folder (or the top) if they're all together.
  const from = new Set(mine.map((f) => f.folderId ?? null));
  const current = from.size === 1 ? [...from][0] : undefined;

  useEffect(() => {
    if (!visible) {
      return;
    }
    setFolders(null);
    setError(false);
    listMyFolderTree()
      .then(setFolders)
      .catch(() => setError(true));
  }, [visible]);

  const pick = (folder: Pick<Folder, 'id' | 'name'> | null) => {
    onClose();
    setTimeout(async () => {
      if (await moveToFolder(files, folder)) {
        onMoved?.();
      }
    }, DURATION.fast);
  };

  const n = mine.length;

  return (
    <>
      <ActionSheet
        visible={visible}
        onClose={onClose}
        title={n === 1 ? `Move "${mine[0].originalName}"` : `Move ${n} items`}
        subtitle={
          files.length > n
            ? `${files.length - n} selected item${
                files.length - n === 1 ? ' was' : 's were'
              } uploaded by others and will stay where they are.`
            : 'Choose a folder. The family sees it in the Family Stash.'
        }
      >
        <ScrollView style={{ maxHeight: height * 0.5 }} keyboardShouldPersistTaps="handled">
          <Row
            icon={FolderPlus}
            label="New folder"
            accent
            onPress={() => {
              onClose();
              setTimeout(() => setNaming(true), DURATION.base);
            }}
          />
          {current !== null && current !== undefined ? (
            <Row
              icon={FolderOpen}
              label="My Stash"
              detail="Take out of the folder"
              onPress={() => pick(null)}
            />
          ) : null}
          {folders === null && !error ? (
            <ActivityIndicator color={t.accent} style={styles.loading} />
          ) : null}
          {error ? (
            <Text variant="small" color={t.error} style={styles.note}>
              Could not load your folders. Check your connection.
            </Text>
          ) : null}
          {folders
            ? folderPaths(folders).map(({ folder, depth }) => (
                <Row
                  key={folder.id}
                  icon={FolderIcon}
                  label={folder.name}
                  detail={folder.id === current ? 'Already here' : folderSummary(folder)}
                  depth={depth}
                  disabled={folder.id === current}
                  onPress={() => pick(folder)}
                />
              ))
            : null}
        </ScrollView>
      </ActionSheet>

      <FolderNameSheet
        visible={naming}
        onClose={() => setNaming(false)}
        title="New folder"
        subtitle={`${n === 1 ? 'The item moves' : `${n} items move`} into it.`}
        submitLabel="Create and move"
        onSubmit={async (name) => {
          const folder = await createFolder(name);
          setTimeout(async () => {
            if (await moveToFolder(files, folder)) {
              onMoved?.();
            }
          }, DURATION.fast);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingRight: spacing.xl,
    paddingVertical: spacing.md,
  },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  loading: { padding: spacing.lg },
  note: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md },
});
