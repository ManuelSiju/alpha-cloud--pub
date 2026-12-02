import React, { useEffect, useState } from 'react';
import { Pressable, StatusBar, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ChevronLeft, Download, Link2, Share2 } from 'lucide-react-native';
import VideoPlayer from '../components/VideoPlayer';
import Text from '../ui/Text';
import { getFile, getStreamUrl } from '../api/files';
import { canShareLink, downloadFile, shareFiles } from '../utils/fileActions';
import { openShareLink } from '../components/ShareLinkSheet';
import { spacing } from '../theme';
import type { FileItem } from '../types/models';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'VideoPlayer'>;

export default function VideoPlayerScreen({ navigation, route }: Props) {
  const { fileId, scope = 'personal' } = route.params;
  const insets = useSafeAreaInsets();
  const [file, setFile] = useState<FileItem | null>(null);

  useEffect(() => {
    let active = true;
    getFile(fileId)
      .then(({ file: f }) => active && setFile(f))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [fileId]);

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#000" />
      <VideoPlayer uri={getStreamUrl(fileId)} style={styles.player} />
      <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={12} accessibilityLabel="Back">
          <ChevronLeft size={26} color="#fff" />
        </Pressable>
        <Text variant="small" weight="600" color="#fff" numberOfLines={1} style={styles.title}>
          {file?.originalName ?? ''}
        </Text>
        {file ? (
          <>
            <Pressable onPress={() => shareFiles([file])} hitSlop={10} accessibilityLabel="Share">
              <Share2 size={22} color="#fff" />
            </Pressable>
            {canShareLink(file, scope) ? (
              <Pressable
                onPress={() => openShareLink({ fileIds: [file.id] }, file.originalName)}
                hitSlop={10}
                accessibilityLabel="Share link"
              >
                <Link2 size={22} color="#fff" />
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => downloadFile(file)}
              hitSlop={10}
              accessibilityLabel="Download"
            >
              <Download size={22} color="#fff" />
            </Pressable>
          </>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  player: { flex: 1 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  title: { flex: 1 },
});
