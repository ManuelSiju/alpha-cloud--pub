import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StatusBar, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  ChevronLeft,
  Download,
  EllipsisVertical,
  Link2,
  Share2,
  Trash2,
} from 'lucide-react-native';
import Text from '../ui/Text';
import Button from '../ui/Button';
import ActionSheet from '../ui/ActionSheet';
import ZoomableImage from '../components/ZoomableImage';
import { getFile, getStreamUrl } from '../api/files';
import {
  canDelete,
  canShareLink,
  confirmDelete,
  downloadFile,
  shareFiles,
} from '../utils/fileActions';
import { openShareLink } from '../components/ShareLinkSheet';
import { fileIconFor } from '../utils/fileIcons';
import { formatBytes, formatRelative, storageLabel } from '../utils/helpers';
import { spacing, useTokens } from '../theme';
import type { FileItem } from '../types/models';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'FileViewer'>;

/** Full-screen viewer: photos zoom; other files show a preview card. */
export default function FileViewerScreen({ navigation, route }: Props) {
  const { fileId, scope = 'personal' } = route.params;
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const [file, setFile] = useState<FileItem | null>(null);
  const [error, setError] = useState('');
  const [loadingImage, setLoadingImage] = useState(true);
  const [chrome, setChrome] = useState(true);
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    let active = true;
    getFile(fileId)
      .then(({ file: f }) => active && setFile(f))
      .catch((err) => active && setError(err.message || 'Could not load file'));
    return () => {
      active = false;
    };
  }, [fileId]);

  const isPhoto = file?.fileType === 'photo';
  const Icon = fileIconFor(file?.fileType, file?.mimeType);

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#000" />
      {!file && !error ? (
        <ActivityIndicator color="#fff" size="large" style={styles.center} />
      ) : null}
      {error ? (
        <Text variant="body" color="#fff" center style={styles.center}>
          {error}
        </Text>
      ) : null}

      {file && isPhoto ? (
        <>
          <ZoomableImage
            uri={getStreamUrl(file.id)}
            onTap={() => setChrome((c) => !c)}
            onLoadEnd={() => setLoadingImage(false)}
          />
          {loadingImage ? <ActivityIndicator style={styles.spinner} color="#fff" /> : null}
        </>
      ) : null}

      {file && !isPhoto ? (
        <View style={styles.doc}>
          <Icon size={72} color={t.accent} strokeWidth={1.5} />
          <Text variant="h3" color="#fff" center numberOfLines={3}>
            {file.originalName}
          </Text>
          <Text variant="small" color="#B0B8C4">
            {formatBytes(file.sizeBytes)}
          </Text>
          <Button title="Open / Download" icon={Download} onPress={() => downloadFile(file)} />
        </View>
      ) : null}

      {chrome ? (
        <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
          <Pressable onPress={() => navigation.goBack()} hitSlop={12} accessibilityLabel="Back">
            <ChevronLeft size={26} color="#fff" />
          </Pressable>
          <Text variant="small" weight="600" color="#fff" numberOfLines={1} style={styles.flex}>
            {file?.originalName ?? ''}
          </Text>
          {file ? (
            <Pressable
              onPress={() => setSheet(true)}
              hitSlop={12}
              accessibilityLabel="More actions"
            >
              <EllipsisVertical size={22} color="#fff" />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {file && chrome ? (
        <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.md }]}>
          <Text variant="tiny" color="#D0D6DE">
            {formatBytes(file.sizeBytes)} · {formatRelative(file.uploadedAt)}
            {file.uploaderName ? ` · ${file.uploaderName}` : ''}
          </Text>
          <View style={styles.actions}>
            <Pressable
              style={styles.action}
              onPress={() => downloadFile(file)}
              accessibilityLabel="Download"
            >
              <Download size={22} color="#fff" />
              <Text variant="tiny" color="#fff">
                Download
              </Text>
            </Pressable>
            <Pressable
              style={styles.action}
              onPress={() => shareFiles([file])}
              accessibilityLabel="Share"
            >
              <Share2 size={22} color="#fff" />
              <Text variant="tiny" color="#fff">
                Share
              </Text>
            </Pressable>
            {canShareLink(file, scope) ? (
              <Pressable
                style={styles.action}
                onPress={() => openShareLink({ fileIds: [file.id] }, file.originalName)}
                accessibilityLabel="Share link"
              >
                <Link2 size={22} color="#fff" />
                <Text variant="tiny" color="#fff">
                  Share link
                </Text>
              </Pressable>
            ) : null}
            {canDelete(file, scope) ? (
              <Pressable
                style={styles.action}
                onPress={() => confirmDelete([file], () => navigation.goBack(), scope)}
                accessibilityLabel="Delete"
              >
                <Trash2 size={22} color={t.error} />
                <Text variant="tiny" color={t.error}>
                  Delete
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      <ActionSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        title={file?.originalName}
        subtitle={
          file
            ? `${file.mimeType} · ${storageLabel(file.storageLocation)} · uploaded by ${
                file.uploaderName || 'someone'
              }`
            : undefined
        }
        actions={
          file
            ? [
                { label: 'Download', icon: Download, onPress: () => downloadFile(file) },
                { label: 'Share', icon: Share2, onPress: () => shareFiles([file]) },
                ...(canShareLink(file, scope)
                  ? [
                      {
                        label: 'Share link',
                        afterClose: true,
                        icon: Link2,
                        onPress: () => openShareLink({ fileIds: [file.id] }, file.originalName),
                      },
                    ]
                  : []),
                ...(canDelete(file, scope)
                  ? [
                      {
                        label: 'Delete',
                        icon: Trash2,
                        destructive: true,
                        onPress: () => confirmDelete([file], () => navigation.goBack(), scope),
                      },
                    ]
                  : []),
              ]
            : []
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  flex: { flex: 1 },
  center: { alignSelf: 'center', padding: spacing.xl },
  spinner: { position: 'absolute', alignSelf: 'center' },
  doc: { alignItems: 'center', gap: spacing.md, padding: spacing.xl },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.md,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  actions: { flexDirection: 'row', justifyContent: 'space-around' },
  action: { alignItems: 'center', gap: 4, minWidth: 72 },
});
