import React from 'react';
import { FlatList, Pressable, StyleSheet } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Download } from 'lucide-react-native';
import Text from '../ui/Text';
import EmptyState from '../ui/EmptyState';
import { ListRow, Screen, SubHeader } from '../ui/Layout';
import { useDownloadsStore } from '../store/downloadsStore';
import { fileIconFor } from '../utils/fileIcons';
import { formatRelative } from '../utils/helpers';
import { useTokens } from '../theme';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'RecentDownloads'>;

export default function RecentDownloadsScreen({ navigation }: Props) {
  const t = useTokens();
  const { items, clear } = useDownloadsStore();
  return (
    <Screen>
      <SubHeader
        title="Recent Downloads"
        onBack={() => navigation.goBack()}
        right={
          items.length ? (
            <Pressable onPress={clear} hitSlop={8}>
              <Text variant="small" weight="600" color={t.accent}>
                Clear
              </Text>
            </Pressable>
          ) : null
        }
      />
      <FlatList
        data={items}
        keyExtractor={(d) => String(d.fileId)}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <ListRow
            icon={fileIconFor(item.fileType)}
            label={item.name}
            detail={formatRelative(item.at)}
            onPress={() =>
              item.fileType === 'video'
                ? navigation.navigate('VideoPlayer', { fileId: item.fileId, scope: 'family' })
                : navigation.navigate('FileViewer', { fileId: item.fileId, scope: 'family' })
            }
          />
        )}
        ListEmptyComponent={
          <EmptyState
            icon={Download}
            title="No downloads yet"
            subtitle="Files you download from Alpha Cloud are listed here."
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingVertical: 8 },
});
