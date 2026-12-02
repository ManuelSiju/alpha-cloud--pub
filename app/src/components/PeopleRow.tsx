import React from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import Text from '../ui/Text';
import FaceAvatar from './FaceAvatar';
import { spacing, useTokens } from '../theme';
import type { Person } from '../types/models';

interface PeopleRowProps {
  people: Person[];
  onOpen: (person: Person) => void;
  onViewAll?: () => void;
  title?: string;
}

const SIZE = 72;

/** "People" strip like Google Photos: round faces, names, "Add name", View all. */
export default function PeopleRow({ people, onOpen, onViewAll, title = 'People' }: PeopleRowProps) {
  const t = useTokens();
  if (!people.length) {
    return null;
  }
  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text variant="h3">{title}</Text>
        {onViewAll ? (
          <Pressable onPress={onViewAll} hitSlop={10} accessibilityRole="button">
            <Text variant="small" weight="600" color={t.accent}>
              View all
            </Text>
          </Pressable>
        ) : null}
      </View>
      <FlatList
        horizontal
        data={people}
        keyExtractor={(p) => String(p.personId)}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <Pressable
            style={styles.person}
            onPress={() => onOpen(item)}
            accessibilityRole="button"
            accessibilityLabel={item.name ? `Photos of ${item.name}` : 'Unnamed person, add a name'}
          >
            <FaceAvatar faceId={item.coverFaceId} name={item.name} size={SIZE} ring={item.isMe} />
            <Text
              variant="small"
              weight={item.name ? '500' : '600'}
              color={item.name ? t.textPrimary : t.accent}
              numberOfLines={2}
              center
            >
              {item.isMe ? 'You' : item.name || 'Add name'}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: spacing.md },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  list: { paddingHorizontal: spacing.lg, gap: spacing.lg },
  person: { width: SIZE + 8, alignItems: 'center', gap: spacing.xs },
});
