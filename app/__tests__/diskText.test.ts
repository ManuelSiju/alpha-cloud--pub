import { progressText } from '../src/utils/diskProgress';
import { describeActivity } from '../src/utils/activityText';

describe('disk and backup activity', () => {
  it('reads as plain sentences', () => {
    expect(
      describeActivity({ action: 'disk_plugged', metadata: { model: 'WD Passport', size: 2e12 } }),
    ).toBe('Disk plugged in: WD Passport 2 TB');
    expect(
      describeActivity({
        action: 'disk_import',
        metadata: { model: 'WD Passport', files: 12, already: 3 },
      }),
    ).toBe('Imported 12 files from WD Passport (3 already in cloud)');
    expect(
      describeActivity({ action: 'backup_finished', metadata: { model: 'WD', files: 1 } }),
    ).toBe('Backup finished on WD: 1 new file');
    expect(
      describeActivity({ action: 'backup_finished', metadata: { model: 'WD', files: 0 } }),
    ).toBe('Backup finished on WD: nothing new');
    expect(
      describeActivity({ action: 'backup_failed', metadata: { model: 'WD', reason: 'disk full' } }),
    ).toBe('Backup stopped on WD: disk full');
    expect(describeActivity({ action: 'disk_auto_unmount', metadata: { model: 'WD' } })).toBe(
      'WD was unmounted after 30 minutes without use',
    );
  });
});

describe('disk progress', () => {
  it('says what is running and how far it got', () => {
    expect(progressText({ kind: 'backup', by: 'Admin', done: 120, total: 900, copied: 30 })).toBe(
      'Backing up · 120 of 900 checked · 30 copied',
    );
    expect(progressText({ kind: 'backup', by: null, done: 0, total: 0, copied: 0 })).toBe(
      'Backing up · 0 of ? checked',
    );
    expect(progressText({ kind: 'import', by: 'Mom', done: 12, total: 40, copied: null })).toBe(
      'Mom is importing · 12 of 40',
    );
  });
});
