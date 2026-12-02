import React, { useCallback, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { MMKV } from 'react-native-mmkv';
import { ScanFace } from 'lucide-react-native';
import Text from '../ui/Text';
import Card from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import { Input } from '../ui/Input';
import { Screen, SubHeader } from '../ui/Layout';
import { toast } from '../ui/Toast';
import FaceAvatar from '../components/FaceAvatar';
import {
  getPeople,
  getPeopleSuggestions,
  rescanFaces,
  updatePerson,
  type PeopleCounts,
} from '../api/photos';
import { useAuthStore } from '../store/authStore';
import { haptic } from '../utils/haptics';
import { spacing, useTokens } from '../theme';
import type { Person } from '../types/models';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'People'>;

// "Not now" answers are remembered on this phone so the same face isn't asked about again.
const storage = new MMKV({ id: 'people' });
function loadSkipped(): number[] {
  try {
    return JSON.parse(storage.getString('skipped') || '[]');
  } catch {
    return [];
  }
}

function PersonTile({
  person,
  size,
  onPress,
}: {
  person: Person;
  size: number;
  onPress: () => void;
}) {
  const t = useTokens();
  return (
    <Pressable
      onPress={onPress}
      style={[styles.tile, { width: size }]}
      accessibilityRole="button"
      accessibilityLabel={
        person.name ? `${person.name}, ${person.photoCount} photos` : 'Unnamed person, add a name'
      }
    >
      <FaceAvatar faceId={person.coverFaceId} name={person.name} size={size} ring={person.isMe} />
      <Text
        variant="small"
        weight={person.name ? '500' : '600'}
        color={person.name ? t.textPrimary : t.accent}
        numberOfLines={1}
        center
      >
        {person.isMe ? 'You' : person.name || 'Add name'}
      </Text>
    </Pressable>
  );
}

/** Who-is-this card: one frequent unnamed face at a time (like Google Photos). */
function WhoIsThis({
  person,
  onNamed,
  onSkip,
}: {
  person: Person;
  onNamed: (p: Person) => void;
  onSkip: (p: Person) => void;
}) {
  const t = useTokens();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!name.trim()) {
      return;
    }
    setSaving(true);
    try {
      const res = await updatePerson(person.personId, { name: name.trim() });
      haptic.success();
      toast.success(`Saved as ${res.person.name}`);
      setName('');
      onNamed(res.person);
    } catch (err) {
      toast.error('Could not save the name', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card style={styles.who}>
      <FaceAvatar faceId={person.coverFaceId} size={88} />
      <View style={styles.whoBody}>
        <Text variant="h3">Who is this?</Text>
        <Text variant="tiny" color={t.textMuted}>
          In {person.photoCount} family photos
        </Text>
        <Input
          value={name}
          onChangeText={setName}
          placeholder="Add a name"
          maxLength={60}
          returnKeyType="done"
          onSubmitEditing={save}
        />
        <View style={styles.whoActions}>
          <Button title="Not now" variant="ghost" size="sm" onPress={() => onSkip(person)} />
          <Button title="Save" size="sm" onPress={save} loading={saving} disabled={!name.trim()} />
        </View>
      </View>
    </Card>
  );
}

export default function PeopleScreen({ navigation }: Props) {
  const t = useTokens();
  const { width } = useWindowDimensions();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const cols = width >= 600 ? 5 : 3;
  const size = Math.floor((width - spacing.lg * 2 - spacing.lg * (cols - 1)) / cols);

  const [people, setPeople] = useState<Person[] | null>(null);
  const [counts, setCounts] = useState<PeopleCounts>({ main: 0, more: 0, hidden: 0 });
  const [more, setMore] = useState<Person[] | null>(null);
  const [hidden, setHidden] = useState<Person[] | null>(null);
  const [suggestions, setSuggestions] = useState<Person[]>([]);
  const [skipped, setSkipped] = useState<number[]>(loadSkipped);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      const [main, sug] = await Promise.all([getPeople('main'), getPeopleSuggestions()]);
      setPeople(main.people);
      setCounts(main.counts);
      setSuggestions(sug.people);
      setError(false);
    } catch {
      setError(true);
      setPeople((p) => p ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      setMore(null);
      setHidden(null);
    }, [load]),
  );

  const open = (p: Person) =>
    navigation.navigate('PersonPhotos', { personId: p.personId, personName: p.name });

  const skip = (p: Person) => {
    const next = [...skipped, p.personId];
    setSkipped(next);
    storage.set('skipped', JSON.stringify(next));
  };

  const ask = suggestions.find((s) => !skipped.includes(s.personId));

  const grid = (list: Person[]) => (
    <View style={styles.grid}>
      {list.map((p) => (
        <PersonTile key={p.personId} person={p} size={size} onPress={() => open(p)} />
      ))}
    </View>
  );

  return (
    <Screen>
      <SubHeader title="People" onBack={() => navigation.goBack()} />
      {people === null ? (
        <View style={[styles.grid, styles.pad]}>
          {Array.from({ length: cols * 3 }).map((_, i) => (
            <Skeleton key={i} width={size} height={size} radius={size / 2} />
          ))}
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
              tintColor={t.accent}
              colors={[t.accent]}
              progressBackgroundColor={t.surface}
            />
          }
        >
          {ask ? (
            <WhoIsThis
              key={ask.personId}
              person={ask}
              onSkip={skip}
              onNamed={() => {
                load();
              }}
            />
          ) : null}

          {people.length ? (
            grid(people)
          ) : (
            <EmptyState
              icon={ScanFace}
              title={error ? "Can't reach the server" : 'No people yet'}
              subtitle={
                error
                  ? 'Check that Tailscale is connected.'
                  : 'Faces in family photos are grouped here automatically after upload.'
              }
              actionLabel={error ? 'Try again' : isAdmin ? 'Scan existing photos' : undefined}
              onAction={
                error
                  ? load
                  : isAdmin
                  ? async () => {
                      try {
                        const { queued } = await rescanFaces();
                        toast.success(
                          queued ? `Scanning ${queued} photos` : 'All photos are already scanned',
                          queued ? 'People appear here as they are found.' : undefined,
                        );
                      } catch (err) {
                        toast.error(
                          'Could not start the scan',
                          err instanceof Error ? err.message : undefined,
                        );
                      }
                    }
                  : undefined
              }
            />
          )}

          {counts.more > 0 ? (
            more ? (
              <>
                <Text variant="tiny" weight="600" color={t.textMuted} style={styles.section}>
                  SEEN IN ONE PHOTO
                </Text>
                {grid(more)}
              </>
            ) : (
              <Pressable
                onPress={() =>
                  getPeople('more')
                    .then((r) => setMore(r.people))
                    .catch(() => toast.error('Could not load'))
                }
                style={styles.link}
                accessibilityRole="button"
              >
                <Text variant="small" weight="600" color={t.accent}>
                  Show {counts.more} more {counts.more === 1 ? 'face' : 'faces'}
                </Text>
              </Pressable>
            )
          ) : null}

          {counts.hidden > 0 ? (
            hidden ? (
              <>
                <Text variant="tiny" weight="600" color={t.textMuted} style={styles.section}>
                  HIDDEN · TAP TO OPEN AND UNHIDE
                </Text>
                {grid(hidden)}
              </>
            ) : (
              <Pressable
                onPress={() =>
                  getPeople('hidden')
                    .then((r) => setHidden(r.people))
                    .catch(() => toast.error('Could not load'))
                }
                style={styles.link}
                accessibilityRole="button"
              >
                <Text variant="small" color={t.textMuted}>
                  Hidden people ({counts.hidden})
                </Text>
              </Pressable>
            )
          ) : null}
        </ScrollView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: spacing.xxxl, paddingTop: spacing.md },
  pad: { paddingTop: spacing.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, paddingHorizontal: spacing.lg },
  tile: { alignItems: 'center', gap: spacing.xs, marginBottom: spacing.sm },
  who: {
    flexDirection: 'row',
    gap: spacing.lg,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.xl,
  },
  whoBody: { flex: 1, gap: spacing.sm },
  whoActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  section: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    paddingBottom: spacing.md,
    letterSpacing: 0.8,
  },
  link: { alignSelf: 'center', paddingVertical: spacing.lg, paddingHorizontal: spacing.xl },
});
