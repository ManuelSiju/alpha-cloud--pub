import React, { useEffect, useState } from 'react';
import { Pressable, Share, StyleSheet, View } from 'react-native';
import { create } from 'zustand';
import { Clock, Copy, GlobeLock, KeyRound, Link2, ShieldCheck } from 'lucide-react-native';
import ActionSheet from '../ui/ActionSheet';
import Button from '../ui/Button';
import Text from '../ui/Text';
import { SegmentedTabs } from '../ui/Layout';
import { toast } from '../ui/Toast';
import { ApiError } from '../api/client';
import {
  createShare,
  SHARE_DURATIONS,
  type CreatedShare,
  type ShareMinutes,
  type ShareTarget,
} from '../api/shares';
import { useAuthStore, withoutAutoLock } from '../store/authStore';
import { useFilesStore } from '../store/filesStore';
import { copyText } from '../utils/nativeFiles';
import { haptic } from '../utils/haptics';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';

// "Share link": a public link anyone can open in a browser with a 6-digit PIN,
// for 15 minutes to 2 hours. Opened from the share actions of files and
// folders; the server decides who may share what.

interface Request {
  target: ShareTarget;
  /** What's being shared, e.g. a file or folder name. */
  title: string;
}

const useShareSheet = create<{ request: Request | null; open: (r: Request | null) => void }>(
  (set) => ({ request: null, open: (request) => set({ request }) }),
);

export function openShareLink(target: ShareTarget, title: string) {
  useShareSheet.getState().open({ target, title });
}

const LABEL: Record<ShareMinutes, string> = {
  15: '15 min',
  30: '30 min',
  60: '1 hour',
  120: '2 hours',
};

function endsAt(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function Note({ icon: Icon, children }: { icon: typeof Clock; children: string }) {
  const t = useTokens();
  return (
    <View style={styles.note}>
      <Icon size={16} color={t.textMuted} />
      <Text variant="tiny" color={t.textSecondary} style={styles.flex}>
        {children}
      </Text>
    </View>
  );
}

export default function ShareLinkSheet() {
  const t = useTokens();
  const { request, open } = useShareSheet();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  // Kept while the sheet slides away so its content doesn't blank out.
  const [shown, setShown] = useState<Request | null>(request);
  const [minutes, setMinutes] = useState<ShareMinutes>(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedShare | null>(null);

  useEffect(() => {
    if (request) {
      setShown(request);
      setMinutes(60);
      setError('');
      setCreated(null);
    }
  }, [request]);

  const close = () => open(null);

  const createLink = async () => {
    if (!shown || busy) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await createShare(shown.target, minutes);
      haptic.success();
      setCreated(result);
      useFilesStore.getState().bump();
    } catch (err) {
      haptic.error();
      if (err instanceof ApiError && err.status === 503) {
        setError(
          isAdmin
            ? 'Public links are not set up on the server yet. Run "make funnel" on the server once.'
            : 'Public links are not set up on the server yet. Ask the admin to turn them on.',
        );
      } else {
        setError(err instanceof ApiError ? err.message : 'Could not create the link. Try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, what: 'Link' | 'PIN') => {
    if (await copyText(text, what === 'PIN')) {
      haptic.light();
      toast.success(`${what} copied`);
    } else {
      toast.error('Could not copy', 'Use Share instead.');
    }
  };

  const shareUrl = (c: CreatedShare) =>
    withoutAutoLock(() =>
      Share.share({
        // The PIN goes separately, so one leaked message isn't enough.
        message: `${shown?.title ?? 'Files'} from Alpha Cloud\n${
          c.url
        }\n\nI'll send you the PIN separately. The link works until ${endsAt(c.share.expiresAt)}.`,
      }),
    ).catch(() => {});

  const sharePin = (c: CreatedShare) =>
    withoutAutoLock(() => Share.share({ message: `PIN for the Alpha Cloud link: ${c.pin}` })).catch(
      () => {},
    );

  return (
    <ActionSheet
      visible={!!request}
      onClose={close}
      title={created ? 'Link ready' : 'Share link'}
      subtitle={shown?.title}
    >
      {!created ? (
        <View style={styles.body}>
          <Note icon={GlobeLock}>
            Anyone with the link and its PIN can open it in a browser. No app or account needed.
          </Note>
          <Text variant="small" weight="600" color={t.textSecondary}>
            Link works for
          </Text>
          <SegmentedTabs
            value={String(minutes)}
            onChange={(k) => setMinutes(Number(k) as ShareMinutes)}
            tabs={SHARE_DURATIONS.map((m) => ({ key: String(m), label: LABEL[m] }))}
          />
          <Note icon={ShieldCheck}>
            Files are encrypted, and the link locks for 30 minutes after 5 wrong PINs. You can
            withdraw it any time in Menu → Shared links.
          </Note>
          {error ? (
            <Text variant="small" color={t.error}>
              {error}
            </Text>
          ) : null}
          <Button
            title={busy ? 'Encrypting…' : 'Create link'}
            icon={Link2}
            onPress={createLink}
            loading={busy}
            fullWidth
          />
        </View>
      ) : (
        <View style={styles.body}>
          <View style={[styles.box, { backgroundColor: t.surfaceAlt, borderColor: t.border }]}>
            <Link2 size={18} color={t.accent} />
            <Text variant="small" numberOfLines={1} ellipsizeMode="middle" style={styles.flex}>
              {created.url}
            </Text>
            <Pressable
              onPress={() => copy(created.url, 'Link')}
              hitSlop={10}
              accessibilityLabel="Copy link"
            >
              <Copy size={18} color={t.accent} />
            </Pressable>
          </View>

          <View
            style={[
              styles.pinBox,
              { backgroundColor: withAlpha(t.accent, 0.08), borderColor: withAlpha(t.accent, 0.3) },
            ]}
          >
            <View style={styles.pinHead}>
              <KeyRound size={16} color={t.accent} />
              <Text variant="tiny" weight="600" color={t.accent}>
                PIN
              </Text>
            </View>
            <Text
              variant="display"
              weight="700"
              style={styles.pin}
              accessibilityLabel={`PIN ${created.pin.split('').join(' ')}`}
            >
              {`${created.pin.slice(0, 3)} ${created.pin.slice(3)}`}
            </Text>
            <Pressable
              onPress={() => copy(created.pin, 'PIN')}
              hitSlop={10}
              style={styles.pinCopy}
              accessibilityLabel="Copy PIN"
            >
              <Copy size={16} color={t.accent} />
              <Text variant="small" weight="600" color={t.accent}>
                Copy PIN
              </Text>
            </Pressable>
          </View>

          <Note icon={KeyRound}>
            The PIN is shown only now. Send it separately from the link (for example, the link by
            message and the PIN by call).
          </Note>
          <Note icon={Clock}>{`Works until ${endsAt(created.share.expiresAt)} (${
            LABEL[created.share.minutes as ShareMinutes] ?? `${created.share.minutes} min`
          }).`}</Note>

          <View style={styles.row}>
            <Button
              title="Share link"
              icon={Link2}
              onPress={() => shareUrl(created)}
              style={styles.flex}
            />
            <Button
              title="Send PIN"
              icon={KeyRound}
              variant="secondary"
              onPress={() => sharePin(created)}
              style={styles.flex}
            />
          </View>
          <Button title="Done" variant="ghost" onPress={close} fullWidth />
        </View>
      )}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, gap: spacing.md },
  note: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    height: 48,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
  },
  pinBox: {
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    gap: spacing.xs,
  },
  pinHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  pin: { letterSpacing: 6 },
  pinCopy: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingTop: spacing.xs },
  row: { flexDirection: 'row', gap: spacing.md },
});
