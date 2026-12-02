import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  EllipsisVertical,
  Eye,
  EyeOff,
  Merge,
  Pencil,
  ScanFace,
  UserCheck,
  UserMinus,
  UserX,
  type LucideIcon,
} from 'lucide-react-native';
import Text from '../ui/Text';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import ActionSheet from '../ui/ActionSheet';
import { Input } from '../ui/Input';
import { Screen, SubHeader } from '../ui/Layout';
import { toast } from '../ui/Toast';
import MediaTile from '../components/MediaTile';
import FaceAvatar from '../components/FaceAvatar';
import {
  getPeople,
  getPerson,
  mergePeople,
  removeFaceFromPerson,
  updatePerson,
} from '../api/photos';
import { getGridColumns } from '../utils/helpers';
import { haptic } from '../utils/haptics';
import { spacing, useTokens } from '../theme';
import type { FileItem, Person, PersonPhoto } from '../types/models';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'PersonPhotos'>;

const GAP = 2;
type Sheet = 'menu' | 'rename' | 'merge' | null;

/** One person's page: their face, name, and every family photo they're in. */
export default function PersonPhotosScreen({ navigation, route }: Props) {
  const { personId } = route.params;
  const t = useTokens();
  const { width } = useWindowDimensions();
  const cols = getGridColumns(width);
  const tile = Math.floor((width - GAP * (cols + 1)) / cols);
  const [person, setPerson] = useState<Person | null>(null);
  const [photos, setPhotos] = useState<PersonPhoto[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [photoSheet, setPhotoSheet] = useState<PersonPhoto | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [others, setOthers] = useState<Person[] | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await getPerson(personId);
      setPerson(data.person);
      setPhotos(data.photos);
      setMissing(false);
    } catch {
      setMissing(true);
      setPhotos((p) => p ?? []);
    }
  }, [personId]);

  useEffect(() => {
    load();
  }, [load]);

  const label = person?.isMe ? 'You' : person?.name || route.params.personName || 'Add a name';
  const who = person?.name || 'this person';

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action();
      haptic.success();
      toast.success(success);
      await load();
      return true;
    } catch (err) {
      toast.error('Could not save', err instanceof Error ? err.message : undefined);
      return false;
    }
  };

  const startRename = () => {
    setName(person?.name || '');
    setSheet('rename');
  };

  const saveName = async () => {
    const clean = name.trim();
    setSaving(true);
    const ok = await run(
      () => updatePerson(personId, { name: clean || null }),
      clean ? `Saved as ${clean}` : 'Name removed',
    );
    setSaving(false);
    if (ok) {
      setSheet(null);
    }
  };

  const openMerge = async () => {
    setOthers(null);
    setSheet('merge');
    try {
      const r = await getPeople('main');
      setOthers(r.people.filter((p) => p.personId !== personId));
    } catch {
      setOthers([]);
    }
  };

  const mergeInto = (target: Person) => {
    setSheet(null);
    const targetName = target.name || 'that person';
    Alert.alert(
      `Same person as ${targetName}?`,
      `The photos of ${who} will show under ${targetName}.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Merge',
          onPress: async () => {
            try {
              await mergePeople(personId, target.personId);
              haptic.success();
              toast.success('Merged');
              navigation.replace('PersonPhotos', {
                personId: target.personId,
                personName: target.name,
              });
            } catch (err) {
              toast.error('Could not merge', err instanceof Error ? err.message : undefined);
            }
          },
        },
      ],
    );
  };

  const notThisPerson = (p: PersonPhoto) => {
    Alert.alert(`Not ${who}?`, 'This photo will be taken out of their group.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const wasLast = (photos?.length ?? 0) <= 1;
          if (
            (await run(() => removeFaceFromPerson(p.faceId), 'Removed from this person')) &&
            wasLast
          ) {
            navigation.goBack(); // nothing left on this page
          }
        },
      },
    ]);
  };

  const hide = async () => {
    if (await run(() => updatePerson(personId, { hidden: true }), 'Hidden from People')) {
      navigation.goBack();
    }
  };

  const menu: { label: string; icon: LucideIcon; onPress: () => void }[] = [];
  if (person) {
    menu.push({ label: person.name ? 'Rename' : 'Add a name', icon: Pencil, onPress: startRename });
    if (person.isMe) {
      menu.push({
        label: "This isn't me",
        icon: UserX,
        onPress: () => run(() => updatePerson(personId, { isMe: false }), 'Unlinked from you'),
      });
    } else if (!person.linked) {
      menu.push({
        label: 'This is me',
        icon: UserCheck,
        onPress: () => run(() => updatePerson(personId, { isMe: true }), 'Linked to you'),
      });
    }
    menu.push({ label: 'Same person as…', icon: Merge, onPress: openMerge });
    menu.push(
      person.hidden
        ? {
            label: 'Show in People',
            icon: Eye,
            onPress: () => run(() => updatePerson(personId, { hidden: false }), 'Shown in People'),
          }
        : { label: 'Hide from People', icon: EyeOff, onPress: hide },
    );
  }

  // MediaTile needs a FileItem; a person's photo has what it shows.
  const asFile = (p: PersonPhoto) =>
    ({ id: p.fileId, originalName: p.originalName, fileType: p.fileType || 'photo' } as FileItem);

  return (
    <Screen>
      <SubHeader
        title=""
        onBack={() => navigation.goBack()}
        right={
          person ? (
            <Pressable onPress={() => setSheet('menu')} hitSlop={10} accessibilityLabel="Options">
              <EllipsisVertical size={22} color={t.textPrimary} />
            </Pressable>
          ) : null
        }
      />

      {photos === null ? (
        <ActivityIndicator style={styles.loading} color={t.accent} />
      ) : missing ? (
        <EmptyState
          icon={ScanFace}
          title="Person not found"
          subtitle="They may have been merged with someone else."
        />
      ) : (
        <FlatList
          data={photos}
          key={cols}
          numColumns={cols}
          keyExtractor={(p) => String(p.fileId)}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            <View style={styles.hero}>
              <FaceAvatar
                faceId={person?.coverFaceId ?? null}
                name={person?.name}
                size={112}
                ring={person?.isMe}
              />
              <Pressable
                onPress={startRename}
                accessibilityRole="button"
                accessibilityLabel={person?.name ? `Rename ${person.name}` : 'Add a name'}
                style={styles.nameRow}
              >
                <Text
                  variant="h1"
                  color={person?.name || person?.isMe ? t.textPrimary : t.accent}
                  center
                >
                  {label}
                </Text>
                <Pencil size={16} color={t.textMuted} />
              </Pressable>
              <Text variant="small" color={t.textMuted}>
                {photos.length} photo{photos.length === 1 ? '' : 's'}
                {person?.hidden ? ' · hidden from People' : ''}
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <MediaTile
              file={asFile(item)}
              size={tile}
              selecting={false}
              selected={false}
              onPress={(f) =>
                f.fileType === 'video'
                  ? navigation.navigate('VideoPlayer', { fileId: f.id, scope: 'family' })
                  : navigation.navigate('FileViewer', { fileId: f.id, scope: 'family' })
              }
              onLongPress={() => setPhotoSheet(item)}
            />
          )}
          ListEmptyComponent={
            <EmptyState
              icon={ScanFace}
              title="No photos"
              subtitle="All photos of this person were removed."
            />
          }
        />
      )}

      <ActionSheet
        visible={sheet === 'menu'}
        onClose={() => setSheet(null)}
        title={label}
        actions={menu}
      />

      <ActionSheet
        visible={sheet === 'rename'}
        onClose={() => setSheet(null)}
        title={person?.name ? 'Rename' : 'Who is this?'}
        subtitle="The name is shared with the family and used in Search."
      >
        <View style={styles.sheetBody}>
          <Input
            value={name}
            onChangeText={setName}
            placeholder="Add a name"
            maxLength={60}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={saveName}
          />
          <Button title="Save" onPress={saveName} loading={saving} fullWidth />
        </View>
      </ActionSheet>

      <ActionSheet
        visible={sheet === 'merge'}
        onClose={() => setSheet(null)}
        title="Same person as…"
        subtitle={`Pick who ${who} really is. Their photos are combined.`}
      >
        {others === null ? (
          <ActivityIndicator color={t.accent} style={styles.loading} />
        ) : others.length ? (
          <FlatList
            horizontal
            data={others}
            keyExtractor={(p) => String(p.personId)}
            contentContainerStyle={styles.mergeList}
            showsHorizontalScrollIndicator={false}
            renderItem={({ item }) => (
              <Pressable
                style={styles.mergeItem}
                onPress={() => mergeInto(item)}
                accessibilityRole="button"
              >
                <FaceAvatar faceId={item.coverFaceId} name={item.name} size={64} />
                <Text
                  variant="tiny"
                  weight="600"
                  numberOfLines={1}
                  center
                  color={item.name ? t.textPrimary : t.accent}
                >
                  {item.isMe ? 'You' : item.name || 'Unnamed'}
                </Text>
              </Pressable>
            )}
          />
        ) : (
          <Text variant="small" color={t.textMuted} center style={styles.sheetBody}>
            No other people yet.
          </Text>
        )}
      </ActionSheet>

      <ActionSheet
        visible={!!photoSheet}
        onClose={() => setPhotoSheet(null)}
        title={photoSheet?.originalName}
        actions={
          photoSheet
            ? [
                {
                  label: `Not ${who}`,
                  icon: UserMinus,
                  destructive: true,
                  onPress: () => notThisPerson(photoSheet),
                },
              ]
            : []
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: spacing.xl, marginBottom: spacing.xl },
  list: { paddingHorizontal: GAP, paddingBottom: spacing.xxxl, gap: GAP },
  row: { gap: GAP },
  hero: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.md,
    paddingBottom: spacing.xl,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
  },
  sheetBody: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, gap: spacing.md },
  mergeList: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, gap: spacing.lg },
  mergeItem: { width: 72, alignItems: 'center', gap: spacing.xs },
});
