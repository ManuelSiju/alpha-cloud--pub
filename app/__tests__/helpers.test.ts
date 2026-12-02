import {
  diskColumns,
  formatBytes,
  formatDuration,
  generateLocalId,
  isHotStorage,
  storageLabel,
} from '../src/utils/helpers';

describe('helpers', () => {
  it('formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1000)).toBe('1 KB');
    // Drives are sold in decimal units: a 1 TB drive must read as 1 TB.
    expect(formatBytes(1_000_204_886_016)).toBe('1 TB');
    expect(formatBytes(500_107_862_016)).toBe('500 GB');
    // Two server drives together: 1.43 TB, never rounded to "1 TB".
    expect(formatBytes(939e9 + 491e9)).toBe('1.4 TB');
    expect(formatBytes(939.4e9)).toBe('939 GB');
    expect(formatBytes(31.6e9)).toBe('31.6 GB');
    expect(formatBytes(1398.4e9)).toBe('1.4 TB');
  });

  it('formats durations', () => {
    expect(formatDuration(65)).toBe('1:05');
  });

  it('generates unique local ids', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generateLocalId()));
    expect(ids.size).toBe(1000);
  });
});

import { daysAgo, formatRelative, groupByPeriod, periodOf } from '../src/utils/helpers';

describe('date grouping', () => {
  // Wednesday 15 Oct 2025, 10:00 local time.
  const now = new Date(2025, 9, 15, 10, 0, 0);
  const at = (d: number, h = 9) => new Date(2025, 9, d, h, 0, 0).toISOString();

  it('counts calendar days, not 24h windows', () => {
    // 23:30 yesterday is "Yesterday" even though it is under 24h ago.
    expect(daysAgo(new Date(2025, 9, 14, 23, 30).toISOString(), now)).toBe(1);
    expect(daysAgo(at(15, 1), now)).toBe(0);
  });

  it('puts items in Today / Yesterday / This Week / Earlier', () => {
    expect(periodOf(at(15), now)).toBe('Today');
    expect(periodOf(at(14), now)).toBe('Yesterday');
    expect(periodOf(at(10), now)).toBe('This Week');
    expect(periodOf(at(1), now)).toBe('Earlier');
  });

  it('groups in spec order and skips empty periods', () => {
    const items = [at(15), at(15, 8), at(1)].map((d, id) => ({ id, d }));
    const groups = groupByPeriod(items, (i) => i.d, now);
    expect(groups.map((g) => g.title)).toEqual(['Today', 'Earlier']);
    expect(groups[0].data).toHaveLength(2);
  });

  it('reads ISO timestamps from the server (UTC with Z)', () => {
    expect(periodOf('2025-10-15T04:00:00Z', now)).not.toBe('Earlier');
    expect(Number.isNaN(new Date('2025-10-15T04:00:00Z').getTime())).toBe(false);
  });

  it('formats relative times', () => {
    expect(formatRelative(now.getTime() - 20_000, now)).toBe('Just now');
    expect(formatRelative(now.getTime() - 5 * 60_000, now)).toBe('5 min ago');
    expect(formatRelative(at(15, 7), now)).toMatch(/^Today at /);
    expect(formatRelative(at(14, 7), now)).toMatch(/^Yesterday at /);
  });
});

jest.mock('react-native-image-picker', () => ({}));
jest.mock('react-native-document-picker', () => ({}));
jest.mock('react-native-mmkv', () => ({
  MMKV: class {
    getString() {
      return undefined;
    }
    set() {}
  },
}));
jest.mock('react-native-device-info', () => ({ getDeviceName: async () => 'test' }));

describe('picked file names', () => {
  const { friendlyName } = require('../src/utils/pickers');
  const now = new Date(2026, 9, 13, 14, 22, 33);

  it('keeps real names', () => {
    expect(friendlyName({ fileName: 'Birthday.jpg' }, 0, now)).toBe('Birthday.jpg');
    expect(
      friendlyName(
        { fileName: 'rn_image_picker_lib_temp_1.jpg', originalPath: '/DCIM/Camera/PXL_1.jpg' },
        0,
        now,
      ),
    ).toBe('PXL_1.jpg');
  });

  it('replaces picker temp names with phone-style ones', () => {
    expect(
      friendlyName({ fileName: 'rn_image_picker_lib_temp_ab12.jpg', type: 'image/jpeg' }, 0, now),
    ).toBe('IMG_20261013_142233.jpg');
    expect(
      friendlyName({ fileName: 'rn_image_picker_lib_temp_cd34.MP4', type: 'video/mp4' }, 2, now),
    ).toBe('VID_20261013_142233_3.mp4');
    expect(
      friendlyName(
        { fileName: 'rn_image_picker_lib_temp_x.jpg', type: 'image/jpeg', timestamp: 'not a date' },
        0,
        now,
      ),
    ).toBe('IMG_20261013_142233.jpg');
  });
});

describe('diskColumns', () => {
  it('gives list, large, medium and small views their columns on phones and tablets', () => {
    expect([360, 800].map((w) => diskColumns('list', w))).toEqual([1, 1]);
    expect([360, 800].map((w) => diskColumns('large', w))).toEqual([2, 3]);
    expect([360, 800].map((w) => diskColumns('medium', w))).toEqual([3, 4]);
    expect([360, 800].map((w) => diskColumns('small', w))).toEqual([5, 6]);
  });
});

describe('storageLabel', () => {
  test('names storage by role, also for older servers', () => {
    expect(storageLabel('hot')).toBe('Main storage');
    expect(storageLabel('cold')).toBe('Archive');
    expect(storageLabel('SSD')).toBe('Main storage');
    expect(storageLabel('hdd')).toBe('Archive');
    expect(isHotStorage('hot')).toBe(true);
    expect(isHotStorage('cold')).toBe(false);
  });
});
