import { Alert } from 'react-native';
import { withdrawShare } from '../api/shares';
import { ApiError } from '../api/client';
import { useFilesStore } from '../store/filesStore';
import { toast } from '../ui/Toast';
import { haptic } from './haptics';
import type { ShareLink } from '../types/models';

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** "Ends at 14:35 (in 42 min)", "Expired at 13:10", "Withdrawn by Admin". */
export function linkStatusText(
  link: Pick<ShareLink, 'status' | 'expiresAt' | 'withdrawnAt' | 'withdrawnByName'>,
  now = Date.now(),
): string {
  if (link.status === 'withdrawn') {
    return link.withdrawnByName ? `Withdrawn by ${link.withdrawnByName}` : 'Withdrawn';
  }
  const ends = Date.parse(link.expiresAt);
  if (link.status === 'expired' || ends <= now) {
    return `Expired at ${clock(link.expiresAt)}`;
  }
  const mins = Math.max(1, Math.ceil((ends - now) / 60_000));
  const left =
    mins >= 60
      ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}`
      : `${mins} min`;
  return `Ends at ${clock(link.expiresAt)} (in ${left})`;
}

/** Confirms, then withdraws a link at once (the owner or an admin). */
export function confirmWithdraw(link: { id: number; title?: string }, onDone?: () => void) {
  Alert.alert(
    'Withdraw link?',
    `${
      link.title ? `"${link.title}": ` : ''
    }it stops working right away, also for anyone who already entered the PIN. This can't be undone; you can make a new link later.`,
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Withdraw',
        style: 'destructive',
        onPress: async () => {
          try {
            await withdrawShare(link.id);
            haptic.success();
            toast.success('Link withdrawn', 'It no longer opens for anyone.');
            useFilesStore.getState().bump();
            onDone?.();
          } catch (err) {
            haptic.error();
            toast.error('Could not withdraw', err instanceof ApiError ? err.message : 'Try again.');
          }
        },
      },
    ],
  );
}
