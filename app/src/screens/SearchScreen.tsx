import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { MMKV } from 'react-native-mmkv';
import { ArrowLeft, Clock, CloudOff, SearchX, X } from 'lucide-react-native';
import Text from '../ui/Text';
import Chip, { ChipRow } from '../ui/Chip';
import EmptyState from '../ui/EmptyState';
import { SearchInput } from '../ui/Input';
import { Screen, SectionTitle } from '../ui/Layout';
import FileRow from '../components/FileRow';
import PeopleRow from '../components/PeopleRow';
import { searchFiles, type SearchParams } from '../api/files';
import { getPeople } from '../api/photos';
import { usePaged } from '../hooks/usePaged';
import { layout, spacing, useTokens } from '../theme';
import type { FileItem, FileType, Person } from '../types/models';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'Search'>;

const storage = new MMKV({ id: 'search' });
const MAX_RECENT = 8;

function loadRecent(): string[] {
  try {
    return JSON.parse(storage.getString('recent') || '[]');
  } catch {
    return [];
  }
}

type Range = 'any' | 'today' | 'week' | 'month';
const RANGE_DAYS: Record<Exclude<Range, 'any'>, number> = { today: 0, week: 6, month: 29 };

/** Start of the user's local day, `daysBack` days ago, as an exact time. */
function localDayStart(daysBack: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysBack);
  return d.toISOString();
}

export default function SearchScreen({ navigation }: Props) {
  const t = useTokens();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [type, setType] = useState<FileType | undefined>();
  const [range, setRange] = useState<Range>('any');
  const [owner, setOwner] = useState<'all' | 'me'>('all');
  const [sort, setSort] = useState<NonNullable<SearchParams['sort']>>('date');
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [people, setPeople] = useState<Person[]>([]);

  useEffect(() => {
    getPeople('main')
      .then((r) => setPeople(r.people))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);

  const filtersOn = !!(type || range !== 'any' || owner === 'me' || sort !== 'date');
  const needle = debounced.toLowerCase();
  const matchingPeople = needle
    ? people.filter((p) => p.name?.toLowerCase().includes(needle)).slice(0, 10)
    : [];
  const clearFilters = () => {
    setType(undefined);
    setRange('any');
    setOwner('all');
    setSort('date');
  };
  const active = !!debounced || filtersOn;

  const fetchPage = useCallback(
    async (page: number) => {
      if (!debounced && !type && range === 'any' && owner === 'all') {
        return { items: [] as FileItem[], total: 0 };
      }
      const from = range === 'any' ? undefined : localDayStart(RANGE_DAYS[range]);
      const res = await searchFiles({
        q: debounced || undefined,
        type,
        owner,
        from,
        sort,
        page,
        limit: 40,
      });
      return { items: res.files, total: res.total };
    },
    [debounced, type, range, owner, sort],
  );
  const { items, total, loading, loadingMore, loadMore, error, refresh } = usePaged(
    fetchPage,
    `${debounced}|${type}|${range}|${owner}|${sort}`,
  );

  const remember = (term: string) => {
    if (!term) {
      return;
    }
    const next = [term, ...recent.filter((r) => r !== term)].slice(0, MAX_RECENT);
    setRecent(next);
    storage.set('recent', JSON.stringify(next));
  };

  const openPerson = (p: Person) => {
    remember(debounced);
    Keyboard.dismiss();
    navigation.navigate('PersonPhotos', { personId: p.personId, personName: p.name });
  };

  const open = (file: FileItem) => {
    remember(debounced);
    Keyboard.dismiss();
    if (file.fileType === 'video') {
      navigation.navigate('VideoPlayer', { fileId: file.id, scope: 'family' });
    } else {
      navigation.navigate('FileViewer', { fileId: file.id, scope: 'family' });
    }
  };

  return (
    <Screen>
      <View style={styles.bar}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={10} accessibilityLabel="Back">
          <ArrowLeft size={22} color={t.textPrimary} />
        </Pressable>
        <View style={styles.flex}>
          <SearchInput
            value={q}
            onChangeText={setQ}
            autoFocus
            onSubmitEditing={() => remember(q.trim())}
          />
        </View>
      </View>

      <ChipRow>
        {filtersOn ? <Chip label="Clear filters" onPress={clearFilters} /> : null}
        {(['photo', 'video', 'document', 'audio'] as FileType[]).map((x) => (
          <Chip
            key={x}
            label={{ photo: 'Photos', video: 'Videos', document: 'Documents', audio: 'Audio' }[x]}
            selected={type === x}
            onPress={() => setType(type === x ? undefined : x)}
          />
        ))}
        <Chip
          label="Only mine"
          selected={owner === 'me'}
          onPress={() => setOwner(owner === 'me' ? 'all' : 'me')}
        />
      </ChipRow>
      <ChipRow>
        {(['today', 'week', 'month'] as Range[]).map((r) => (
          <Chip
            key={r}
            label={{ today: 'Today', week: 'This week', month: 'This month', any: '' }[r]}
            selected={range === r}
            onPress={() => setRange(range === r ? 'any' : r)}
          />
        ))}
        {(['date', 'name', 'size'] as const).map((s) => (
          <Chip
            key={s}
            label={`Sort: ${s[0].toUpperCase()}${s.slice(1)}`}
            selected={sort === s}
            onPress={() => setSort(s)}
          />
        ))}
      </ChipRow>

      {!active ? (
        recent.length || people.length ? (
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            <PeopleRow
              people={people.slice(0, 15)}
              onOpen={openPerson}
              onViewAll={() => navigation.navigate('People')}
            />
            {recent.length ? (
              <>
                <SectionTitle
                  title="Recent searches"
                  right={
                    <Pressable
                      onPress={() => {
                        setRecent([]);
                        storage.set('recent', '[]');
                      }}
                      hitSlop={8}
                    >
                      <Text variant="tiny" weight="600" color={t.accent}>
                        CLEAR
                      </Text>
                    </Pressable>
                  }
                />
                {recent.map((r) => (
                  <Pressable
                    key={r}
                    onPress={() => setQ(r)}
                    style={({ pressed }) => [
                      styles.recent,
                      pressed && { backgroundColor: t.surfaceAlt },
                    ]}
                  >
                    <Clock size={18} color={t.textMuted} />
                    <Text variant="body" style={styles.flex}>
                      {r}
                    </Text>
                    <Pressable
                      hitSlop={8}
                      onPress={() => {
                        const next = recent.filter((x) => x !== r);
                        setRecent(next);
                        storage.set('recent', JSON.stringify(next));
                      }}
                    >
                      <X size={16} color={t.textMuted} />
                    </Pressable>
                  </Pressable>
                ))}
              </>
            ) : null}
          </ScrollView>
        ) : (
          <EmptyState
            icon={SearchX}
            title="Search the family cloud"
            subtitle="Search everyone's photos, videos and files by name, uploader, person or date."
          />
        )
      ) : loading && !items.length ? (
        <ActivityIndicator color={t.accent} style={styles.loading} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(f) => String(f.id)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={({ item }) => <FileRow file={item} onPress={open} showUploader />}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={
            <>
              <PeopleRow people={matchingPeople} onOpen={openPerson} />
              {items.length || loading ? (
                <Text variant="tiny" color={t.textMuted} style={styles.count}>
                  {loading ? 'Searching…' : `${total} file${total === 1 ? '' : 's'}`}
                  {!loading && owner === 'all' ? ' across the family' : ''}
                </Text>
              ) : null}
            </>
          }
          ListEmptyComponent={
            error ? (
              <EmptyState
                icon={CloudOff}
                title="Can't reach the server"
                subtitle="Check that Tailscale is connected."
                actionLabel="Try again"
                onAction={refresh}
              />
            ) : matchingPeople.length ? null : (
              <EmptyState
                icon={SearchX}
                title="No results"
                subtitle={
                  filtersOn
                    ? 'Try fewer filters or another name.'
                    : 'Try another name, a person, or a date.'
                }
                actionLabel={filtersOn ? 'Clear filters' : undefined}
                onAction={filtersOn ? clearFilters : undefined}
              />
            )
          }
          ListFooterComponent={
            loadingMore ? <ActivityIndicator color={t.accent} style={styles.loading} /> : null
          }
          contentContainerStyle={styles.list}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bar: {
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  recent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  count: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  list: { paddingBottom: spacing.xxxl },
  loading: { padding: spacing.xl },
});
