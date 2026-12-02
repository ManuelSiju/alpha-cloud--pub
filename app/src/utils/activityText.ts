import type { ActivityItem } from '../types/models';
import { formatBytes } from './helpers';

/** A plain sentence for entries that aren't about a file. */
export function describeActivity(item: Pick<ActivityItem, 'action' | 'metadata'>): string | null {
  const m = item.metadata as Record<string, string | undefined>;
  const who = m.targetName || 'someone';
  switch (item.action) {
    case 'role_change':
      return m.to === 'admin' ? `Made ${who} an admin` : `Removed admin rights from ${who}`;
    case 'sign_out_all':
      return `Signed ${who} out on all devices`;
    case 'reset_pin':
      return `Reset ${who}'s PIN`;
    case 'remove_user':
      return `Removed ${who} from Alpha Cloud`;
    case 'name_person':
      return m.personName ? `Named a person "${m.personName}"` : 'Named a person';
    case 'hide_person':
      return 'Hid a person from People';
    case 'unhide_person':
      return 'Showed a hidden person again';
    case 'merge_people':
      return m.personName ? `Merged two groups into "${m.personName}"` : 'Merged two people';
    case 'remove_face':
      return 'Took a photo out of a person';
    case 'rescan_faces':
      return `Started a face scan of ${m.photos ?? 'all'} photos`;
    case 'empty_trash':
      return `Emptied the Recycle Bin (${m.count ?? 0} item${Number(m.count) === 1 ? '' : 's'})`;
    case 'folder_create':
      return `Created the folder "${m.folderName ?? ''}"`;
    case 'folder_rename':
      return `Renamed the folder "${m.from ?? ''}" to "${m.folderName ?? ''}"`;
    case 'folder_delete': {
      const files = Number(m.files) || 0;
      return (
        `Deleted the folder "${m.folderName ?? ''}"` +
        (files ? ` (${files} file${files === 1 ? '' : 's'} to the Recycle Bin)` : '')
      );
    }
    case 'move': {
      const n = Number(m.count) || 0;
      const what = `${n} file${n === 1 ? '' : 's'}`;
      return m.folderName ? `Moved ${what} to "${m.folderName}"` : `Took ${what} out of a folder`;
    }
    case 'share_create': {
      const mins = Number(m.minutes) || 0;
      const length = mins >= 60 ? `${mins / 60} hour${mins === 60 ? '' : 's'}` : `${mins} min`;
      return `Made a public link to "${m.title ?? ''}" for ${length}`;
    }
    case 'share_revoke':
      return m.ownerName
        ? `Withdrew ${m.ownerName}'s link to "${m.title ?? ''}"`
        : `Withdrew the link to "${m.title ?? ''}"`;
    case 'storage_warning':
      return m.level === 'full'
        ? `${m.drive ?? 'A drive'} is ${m.percent ?? 95}% full: uploads are refused`
        : `${m.drive ?? 'A drive'} is ${m.percent ?? 90}% full`;
    case 'qb_on':
      return m.reason ? `qBittorrent turned on (${m.reason})` : 'Turned qBittorrent on';
    case 'qb_off':
      return 'Turned qBittorrent off';
    case 'qb_auto_off':
      return m.reason === 'auto'
        ? 'qBittorrent turned off automatically'
        : `qBittorrent turned off (${m.reason ?? 'outside the app'})`;
    case 'qb_keep_on':
      return 'Kept qBittorrent on 2 more hours';
    case 'qb_auto_off_hours':
      return `Set qBittorrent to turn off after ${m.hours ?? '?'} h`;
    case 'disk_plugged':
      return `Disk plugged in: ${m.model ?? 'USB disk'}${
        m.size ? ` ${formatBytes(Number(m.size))}` : ''
      }`;
    case 'disk_removed':
      return `Disk removed: ${m.model ?? 'USB disk'}`;
    case 'disk_browse':
      return `Browsed ${m.model ?? 'a disk'}`;
    case 'disk_import':
      return (
        `Imported ${m.files ?? 0} file${Number(m.files) === 1 ? '' : 's'} from ${
          m.model ?? 'a disk'
        }` + (m.already ? ` (${m.already} already in cloud)` : '')
      );
    case 'disk_ejected':
      return `Safely unplugged ${m.model ?? 'a disk'}`;
    case 'disk_auto_unmount':
      return `${m.model ?? 'A disk'} was unmounted after 30 minutes without use`;
    case 'disk_format':
      return `Formatted ${m.model ?? 'a disk'} (${m.fstype ?? ''})`;
    case 'backup_started':
      return `Backup started on ${m.model ?? 'a disk'}`;
    case 'backup_finished':
      return Number(m.files)
        ? `Backup finished on ${m.model ?? 'a disk'}: ${m.files} new file${
            Number(m.files) === 1 ? '' : 's'
          }`
        : `Backup finished on ${m.model ?? 'a disk'}: nothing new`;
    case 'backup_failed':
      return `Backup stopped on ${m.model ?? 'a disk'}: ${m.reason ?? 'unknown reason'}`;
    case 'add_torrent':
      return m.name ? `Added torrent ${m.name}` : 'Added a torrent';
    case 'delete_torrent':
      return 'Removed a torrent';
    default:
      return null;
  }
}
