import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StatusBar, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderInput,
} from 'lucide-react-native';
import Text from '../ui/Text';
import Button from '../ui/Button';
import { toast } from '../ui/Toast';
import ZoomableImage from '../components/ZoomableImage';
import { checkInCloud, diskDownloadLinks, diskThumbUrl, importFromDisk } from '../api/disks';
import { ApiError } from '../api/client';
import { enqueueDownload, hasNativeDownloads } from '../utils/nativeFiles';
import { formatBytes } from '../utils/helpers';
import { haptic } from '../utils/haptics';
import { spacing } from '../theme';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'DiskImageViewer'>;

const errText = (err: unknown) => (err instanceof ApiError ? err.message : 'Try again.');

/**
 * Full-screen photos from a plug-in disk. Shows the server's 1600 px JPEG
 * preview (HEIC included, rotated upright), never changes the disk.
 * Swipe or the arrows for the next photo; pinch or double-tap to zoom.
 */
export default function DiskImageViewerScreen({ navigation, route }: Props) {
  const { diskId, images } = route.params;
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(route.params.index);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [inCloud, setInCloud] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const image = images[index];

  useEffect(() => {
    setLoading(true);
    setFailed(false);
    if (image && inCloud[image.path] === undefined) {
      checkInCloud(diskId, [image.path])
        .then((r) => setInCloud((prev) => ({ ...prev, ...r })))
        .catch(() => {});
    }
    // Only when the photo changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diskId, image?.path]);

  const go = (step: 1 | -1) => {
    const next = index + step;
    if (next >= 0 && next < images.length) {
      haptic.selection();
      setIndex(next);
    }
  };

  const download = async () => {
    try {
      const url = (await diskDownloadLinks(diskId, [image.path])).get(image.path);
      if (!url || !hasNativeDownloads) {
        throw new Error('Downloads are not available');
      }
      await enqueueDownload(url, image.name, 'application/octet-stream');
      toast.success('Download started', 'The original goes to Downloads/Alpha Cloud.');
    } catch (err) {
      toast.error('Could not download', errText(err));
    }
  };

  const doImport = async () => {
    setBusy(true);
    try {
      const res = await importFromDisk(diskId, [image.path]);
      haptic.success();
      toast.success('Importing', `A copy goes to My Stash → "${res.folderName}".`);
      setInCloud((prev) => ({ ...prev, [image.path]: true }));
    } catch (err) {
      toast.error('Could not import', errText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!image) {
    return null;
  }
  const already = !!inCloud[image.path];

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#000" />
      <ZoomableImage
        // A new key resets the zoom for each photo.
        key={image.path}
        uri={diskThumbUrl(diskId, image.path, 'view')}
        onTap={() => setChrome((c) => !c)}
        onLoadEnd={() => setLoading(false)}
        onError={() => {
          setLoading(false);
          setFailed(true);
        }}
        onSwipe={go}
      />
      {loading ? <ActivityIndicator style={styles.center} color="#fff" size="large" /> : null}
      {failed ? (
        <Text variant="body" color="#fff" center style={styles.center}>
          No preview for this photo. Download it to open it on the phone.
        </Text>
      ) : null}

      {chrome ? (
        <>
          <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
            <Pressable
              onPress={() => navigation.goBack()}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <ChevronLeft size={28} color="#fff" />
            </Pressable>
            <View style={styles.flex}>
              <Text variant="small" weight="600" color="#fff" numberOfLines={1}>
                {image.name}
              </Text>
              <Text variant="tiny" color="rgba(255,255,255,0.7)">
                {index + 1} of {images.length}
                {image.size ? ` · ${formatBytes(image.size)}` : ''}
                {already ? ' · already in the cloud' : ''}
              </Text>
            </View>
          </View>

          {index > 0 ? (
            <Pressable
              onPress={() => go(-1)}
              style={[styles.arrow, styles.left]}
              accessibilityRole="button"
              accessibilityLabel="Previous photo"
            >
              <ChevronLeft size={28} color="#fff" />
            </Pressable>
          ) : null}
          {index < images.length - 1 ? (
            <Pressable
              onPress={() => go(1)}
              style={[styles.arrow, styles.right]}
              accessibilityRole="button"
              accessibilityLabel="Next photo"
            >
              <ChevronRight size={28} color="#fff" />
            </Pressable>
          ) : null}

          <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.md }]}>
            <Button title="Download" icon={Download} variant="secondary" onPress={download} />
            <Button
              title={already ? 'In cloud' : 'Import'}
              icon={already ? CheckCircle2 : FolderInput}
              disabled={already}
              loading={busy}
              onPress={doImport}
            />
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  flex: { flex: 1 },
  center: { position: 'absolute', alignSelf: 'center', top: '48%', paddingHorizontal: spacing.xl },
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
  arrow: {
    position: 'absolute',
    top: '46%',
    padding: spacing.sm,
    borderRadius: 24,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  left: { left: spacing.sm },
  right: { right: spacing.sm },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.md,
    paddingTop: spacing.md,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
});
