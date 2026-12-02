import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CloudUpload, X } from 'lucide-react-native';
import Text from '../ui/Text';
import Card from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { SuccessCheck } from '../ui/Progress';
import { SectionTitle } from '../ui/Layout';
import UploadRow from '../components/UploadRow';
import { openUploadSheet } from '../components/UploadSheet';
import { useUploadStore } from '../store/uploadStore';
import { layout, spacing, useTokens } from '../theme';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'Upload'>;

/** Upload progress: every file in the queue with its own bar, cancel and retry. */
export default function UploadScreen({ navigation }: Props) {
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const { items, clearFinished, retryAllFailed } = useUploadStore();

  const active = items.filter((i) => i.status === 'queued' || i.status === 'uploading');
  const finished = items.filter((i) => i.status === 'done');
  const failed = items.filter((i) => i.status === 'error');
  const allDone = active.length === 0 && failed.length === 0 && finished.length > 0;

  return (
    <View style={[styles.container, { backgroundColor: t.bg, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: t.border }]}>
        <Text variant="h2">Uploads</Text>
        <Pressable onPress={() => navigation.goBack()} hitSlop={12} accessibilityLabel="Close">
          <X size={24} color={t.textPrimary} />
        </Pressable>
      </View>

      {items.length === 0 ? (
        <EmptyState
          icon={CloudUpload}
          title="Nothing uploading"
          subtitle="Tap + at the bottom of the app to add photos, videos or files."
          actionLabel="Upload"
          onAction={openUploadSheet}
        />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxxl }]}
        >
          {allDone ? (
            <Card style={styles.complete}>
              <SuccessCheck size={72} />
              <Text variant="h3">Upload complete</Text>
              <Text variant="small" color={t.textSecondary} center>
                {finished.length} file{finished.length === 1 ? '' : 's'} saved to the family cloud
              </Text>
              <View style={styles.actions}>
                <Button
                  title="Done"
                  variant="secondary"
                  onPress={() => {
                    clearFinished();
                    navigation.goBack();
                  }}
                />
                <Button title="Upload more" onPress={openUploadSheet} />
              </View>
            </Card>
          ) : null}

          {failed.length > 1 ? (
            <View style={styles.retryAll}>
              <Button
                title={`Retry ${failed.length} failed`}
                variant="secondary"
                size="sm"
                onPress={retryAllFailed}
              />
            </View>
          ) : null}

          <SectionTitle
            title={active.length ? `Uploading ${active.length}` : 'This session'}
            right={
              !active.length ? (
                <Pressable onPress={clearFinished} hitSlop={8}>
                  <Text variant="tiny" weight="600" color={t.accent}>
                    CLEAR
                  </Text>
                </Pressable>
              ) : null
            }
          />
          <View style={styles.queue}>
            {items.map((item) => (
              <UploadRow key={item.id} item={item} />
            ))}
          </View>
          <Text variant="tiny" color={t.textMuted} center style={styles.hint}>
            Uploads keep going if you leave this screen or switch apps.
          </Text>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  content: { paddingTop: spacing.lg },
  complete: {
    marginHorizontal: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
  },
  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm },
  retryAll: { alignItems: 'flex-end', paddingHorizontal: spacing.lg },
  queue: { paddingHorizontal: spacing.lg, gap: spacing.sm },
  hint: { padding: spacing.xl },
});
