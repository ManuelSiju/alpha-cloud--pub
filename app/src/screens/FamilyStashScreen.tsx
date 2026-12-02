import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CloudOff, Download, Link2, Share2, Trash2, Users } from 'lucide-react-native';
import Header from '../ui/Header';
import Text from '../ui/Text';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import ActionSheet from '../ui/ActionSheet';
import Chip, { ChipRow } from '../ui/Chip';
import { FocusFade, Screen } from '../ui/Layout';
import MediaTile from '../components/MediaTile';
import PeopleRow from '../components/PeopleRow';
import FolderRow from '../components/FolderRow';
import FolderOptionsSheet from '../components/FolderOptionsSheet';
import { getFamilyStash } from '../api/files';
import { listFolders } from '../api/folders';
import { getPeople } from '../api/photos';
import { getFamily } from '../api/users';
import { usePaged } from '../hooks/usePaged';
import { useFolders } from '../hooks/useFolders';
import {
  canDelete,
  canShareLink,
  confirmDelete,
  downloadFile,
  shareFiles,
} from '../utils/fileActions';
import { openShareLink } from '../components/ShareLinkSheet';
import { getGridColumns, groupByPeriod } from '../utils/helpers';
import { spacing, useTokens } from '../theme';
import type { FamilyMember, FileItem, Folder, Person } from '../types/models';
import type { MainStackParamList, MainTabParamList } from '../types/navigation';

type Props = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, 'Family'>,
  NativeStackScreenProps<MainStackParamList>
>;

const GAP = 2;

/**
 * Everyone's uploads as one photo grid, newest first. Faces sit on top as a
 * small People row (like Google Photos), then the family's folders; the grid
 * below holds the files that aren't in a folder and stays the main thing.
 */
export default function FamilyStashScreen({ navigation, route }: Props) {
  const t = useTokens();
  const { width } = useWindowDimensions();
  const cols = getGridColumns(width);
  const tile = Math.floor((width - GAP * (cols + 1)) / cols);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [member, setMember] = useState<number | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [sheetFile, setSheetFile] = useState<FileItem | null>(null);
  const [folderMenu, setFolderMenu] = useState<Folder | null>(null);

  // Opened from Menu → a family member: show just their uploads.
  const memberParam = route.params?.memberId;
  useEffect(() => {
    if (memberParam) {
      setMember(memberParam);
      navigation.setParams({ memberId: undefined });
    }
  }, [memberParam, navigation]);

  useEffect(() => {
    getFamily()
      .then((r) => setMembers(r.members.filter((m) => m.fileCount > 0)))
      .catch(() => setMembers([]));
  }, []);

  // Names change on the People pages; refresh the row whenever we come back.
  useFocusEffect(
    useCallback(() => {
      getPeople('main')
        .then((r) => setPeople(r.people.slice(0, 15)))
        .catch(() => {});
    }, []),
  );

  const fetchPage = useCallback(
    async (page: number) => {
      const res = await getFamilyStash(page, 60, member ?? undefined, true);
      return { items: res.files, total: res.total };
    },
    [member],
  );
  const { items, loading, refreshing, loadingMore, error, refresh, loadMore } = usePaged(
    fetchPage,
    String(member),
  );
  const { folders } = useFolders(
    () => listFolders('family', member ?? undefined),
    `family-${member}`,
  );
  const openFolder = useCallback(
    (f: Folder) => navigation.navigate('Folder', { folderId: f.id, name: f.name }),
    [navigation],
  );

  // Today / Yesterday / This Week / Earlier, each split into rows of `cols` tiles.
  const sections = useMemo(
    () =>
      groupByPeriod(items, (f) => f.uploadedAt).map((g) => {
        const rows: FileItem[][] = [];
        for (let i = 0; i < g.data.length; i += cols) {
          rows.push(g.data.slice(i, i + cols));
        }
        return { title: g.title, count: g.data.length, data: rows };
      }),
    [items, cols],
  );

  const open = useCallback(
    (file: FileItem) => {
      if (file.fileType === 'video') {
        navigation.navigate('VideoPlayer', { fileId: file.id, scope: 'family' });
      } else if (file.fileType === 'photo') {
        navigation.navigate('FileViewer', { fileId: file.id, scope: 'family' });
      } else {
        setSheetFile(file);
      }
    },
    [navigation],
  );

  const header = (
    <>
      {members.length > 1 ? (
        <ChipRow>
          <Chip label="Everyone" selected={member === null} onPress={() => setMember(null)} />
          {members.map((m) => (
            <Chip
              key={m.id}
              label={m.name.split(' ')[0]}
              initials={m.initials}
              selected={member === m.id}
              onPress={() => setMember(m.id)}
            />
          ))}
        </ChipRow>
      ) : null}
      {member === null ? (
        <PeopleRow
          people={people}
          onOpen={(p) =>
            navigation.navigate('PersonPhotos', { personId: p.personId, personName: p.name })
          }
          onViewAll={() => navigation.navigate('People')}
        />
      ) : null}
      <FolderRow folders={folders} onOpen={openFolder} onLongPress={setFolderMenu} showOwner />
      {folders.length && items.length ? (
        <Text variant="h3" style={styles.filesTitle}>
          Files
        </Text>
      ) : null}
    </>
  );

  return (
    <Screen>
      <Header />
      <FocusFade>
        {loading && !items.length ? (
          <>
            {header}
            <View style={styles.skeleton}>
              {Array.from({ length: cols * 5 }).map((_, i) => (
                <Skeleton key={i} width={tile} height={tile} radius={0} />
              ))}
            </View>
          </>
        ) : (
          <SectionList
            sections={sections}
            keyExtractor={(row) => row.map((f) => f.id).join('-')}
            stickySectionHeadersEnabled={false}
            ListHeaderComponent={header}
            contentContainerStyle={styles.list}
            onEndReached={loadMore}
            onEndReachedThreshold={0.6}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={refresh}
                tintColor={t.accent}
                colors={[t.accent]}
                progressBackgroundColor={t.surface}
              />
            }
            renderSectionHeader={({ section }) => (
              <Text
                variant="tiny"
                weight="600"
                color={t.textSecondary}
                style={styles.sectionHeader}
              >
                {section.title.toUpperCase()} · {section.count}
              </Text>
            )}
            renderItem={({ item: row }) => (
              <View style={styles.row}>
                {row.map((f) => (
                  <MediaTile
                    key={f.id}
                    file={f}
                    size={tile}
                    selecting={false}
                    selected={false}
                    showUploader
                    onPress={open}
                    onLongPress={setSheetFile}
                  />
                ))}
              </View>
            )}
            ListEmptyComponent={
              error ? (
                <EmptyState
                  icon={CloudOff}
                  title="Could not load"
                  subtitle={error}
                  actionLabel="Try again"
                  onAction={refresh}
                />
              ) : folders.length ? null : (
                <EmptyState
                  icon={Users}
                  title="Family Stash is empty"
                  subtitle="Family members' uploads appear here"
                />
              )
            }
            ListFooterComponent={
              loadingMore ? <ActivityIndicator color={t.accent} style={styles.more} /> : null
            }
          />
        )}
      </FocusFade>

      <ActionSheet
        visible={!!sheetFile}
        onClose={() => setSheetFile(null)}
        title={sheetFile?.originalName}
        subtitle={sheetFile?.uploaderName ? `Uploaded by ${sheetFile.uploaderName}` : undefined}
        actions={
          sheetFile
            ? [
                { label: 'Download', icon: Download, onPress: () => downloadFile(sheetFile) },
                { label: 'Share', icon: Share2, onPress: () => shareFiles([sheetFile]) },
                // Public links from the Family Stash: admins only.
                ...(canShareLink(sheetFile, 'family')
                  ? [
                      {
                        label: 'Share link',
                        afterClose: true,
                        icon: Link2,
                        onPress: () =>
                          openShareLink({ fileIds: [sheetFile.id] }, sheetFile.originalName),
                      },
                    ]
                  : []),
                ...(canDelete(sheetFile, 'family')
                  ? [
                      {
                        label: 'Delete',
                        icon: Trash2,
                        destructive: true,
                        onPress: () => confirmDelete([sheetFile], undefined, 'family'),
                      },
                    ]
                  : []),
              ]
            : []
        }
      />
      <FolderOptionsSheet
        scope="family"
        folder={folderMenu}
        onClose={() => setFolderMenu(null)}
        onOpen={openFolder}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingBottom: spacing.xxxl, paddingHorizontal: GAP },
  sectionHeader: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    letterSpacing: 0.8,
  },
  row: { flexDirection: 'row', gap: GAP, marginBottom: GAP, paddingHorizontal: GAP / 2 },
  skeleton: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GAP,
    paddingHorizontal: GAP,
    paddingTop: spacing.md,
  },
  more: { padding: spacing.lg },
  filesTitle: { paddingHorizontal: spacing.lg - GAP, paddingTop: spacing.lg },
});
