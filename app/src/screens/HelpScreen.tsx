import React from 'react';
import { Linking, ScrollView, StyleSheet } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Mail } from 'lucide-react-native';
import Text from '../ui/Text';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { Collapsible, Screen, SubHeader } from '../ui/Layout';
import { spacing, useTokens } from '../theme';
import { SUPPORT_EMAIL } from '../config';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'Help'>;

const FAQ: { q: string; a: string }[] = [
  {
    q: 'How do I log in? There is no password.',
    a: 'Your Tailscale account is your login. When Tailscale is connected on this phone, the server knows who you are. Your 4-digit PIN (or fingerprint) only unlocks the app on this phone.',
  },
  {
    q: 'Which PIN does Alpha Cloud use?',
    a: 'Only the 4-digit app PIN you created in Alpha Cloud. Fingerprint or face (Settings → Security) is a shortcut for that PIN; if it fails, tap "Use app PIN". Your phone\'s own screen-lock PIN is never asked.',
  },
  {
    q: 'Why does the app ask for my PIN?',
    a: 'When you leave Alpha Cloud for longer than the session timeout (Menu → Settings → Security), it locks. Opening the camera, gallery or file picker from the app never locks it.',
  },
  {
    q: 'Who can see my uploads?',
    a: 'Everyone in the family sees uploads in the Family Stash. Only you and the admin can delete your files.',
  },
  {
    q: 'I forgot my PIN.',
    a: 'Ask the admin to reset it (Admin Panel → Users → Reset PIN). You then create a new one.',
  },
  {
    q: '"Cannot reach the server".',
    a: 'Open the Tailscale app and check it says Connected. Then pull down to refresh.',
  },
  {
    q: 'How do I become an admin?',
    a: 'The server owner is admin automatically. Others are made admin from the Admin Panel, or with "make admin EMAIL=…" on the server.',
  },
  {
    q: 'Where are photos stored?',
    a: 'On the family server. If the server has a second disk, older files move to its archive storage after a while. The storage card shows the real space on each drive.',
  },
  {
    q: 'How do folders work?',
    a: 'In My Stash, tap "New folder" (or + → New folder), then + inside the folder to add photos, videos or documents. To file uploads you already have, long-press them in My Stash and choose "Move to folder". Your family sees your folders in the Family Stash and can open and download from them; only you add to them, and you or an admin can rename or delete them. Deleting a folder sends its files to the Recycle Bin.',
  },
  {
    q: 'How do I share with someone outside the family?',
    a: 'Long-press your photos (or open a folder → ⋮) and tap "Share link". Pick how long it works (15 min to 2 hours) and tap Create link. You get a link and a 6-digit PIN: send them separately. They open the link in any browser and type the PIN; no app or account needed. Files are encrypted, and 5 wrong PINs lock the link for 30 minutes. Withdraw a link any time in Menu → Shared links. Only admins can share items from the Family Stash.',
  },
  {
    q: 'I plugged a disk into the server. What happens?',
    a: 'It is opened read-only and everyone gets a notification. Nothing else happens until someone taps: Browse (look at the files, download one to your phone, or Import copies into My Stash → "Imported from disk – <date>"), Ignore, or Safely unplug. Admins can also Back up, which copies family files that are not on the disk yet and never deletes or replaces anything there. Menu → Disks shows every connected disk. (Only on servers set up for plug-in disks; otherwise Disks is not shown.)',
  },
  {
    q: 'Where are People (faces)?',
    a: 'Open the Family tab: the round faces at the top are people found in family photos. Tap one to see every photo they are in, or View all for everyone. Tap "Add name" to name someone; the name is shared with the family and works in Search.',
  },
  {
    q: 'A face is wrong or someone appears twice.',
    a: 'Open the person, tap ⋮ for Rename, "Same person as…" (merge two groups), "This is me", or Hide. Long-press a photo that isn\'t them and choose "Not this person". Faces seen only once stay hidden under "Show more".',
  },
  {
    q: 'Faces are not grouped into People.',
    a: 'Face grouping runs on the server after each upload. For photos uploaded earlier, an admin can use Admin Panel → Scan photos for faces. If it stays empty, ask the admin to run "make models" on the server.',
  },
];

export default function HelpScreen({ navigation }: Props) {
  const t = useTokens();
  return (
    <Screen>
      <SubHeader title="Help Center" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.content}>
        {FAQ.map((item) => (
          <Collapsible key={item.q} title={item.q}>
            <Text variant="body" color={t.textSecondary} style={styles.answer}>
              {item.a}
            </Text>
          </Collapsible>
        ))}
        <Card style={styles.contact}>
          <Text variant="h3">Still stuck?</Text>
          <Text variant="small" color={t.textSecondary}>
            {SUPPORT_EMAIL
              ? `Email ${SUPPORT_EMAIL}. Include what you tapped and what you saw.`
              : 'Ask the person who runs your family server. Tell them what you tapped and what you saw.'}
          </Text>
          {SUPPORT_EMAIL ? (
            <Button
              title="Email support"
              icon={Mail}
              variant="secondary"
              onPress={() =>
                Linking.openURL(
                  `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Alpha Cloud help')}`,
                )
              }
            />
          ) : null}
        </Card>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: spacing.xxxl },
  answer: { paddingHorizontal: spacing.lg },
  contact: { margin: spacing.lg, gap: spacing.sm },
});
