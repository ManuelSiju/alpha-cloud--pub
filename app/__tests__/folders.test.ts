import { folderPaths, folderSummary } from '../src/utils/folders';
import { describeActivity } from '../src/utils/activityText';
import type { Folder } from '../src/types/models';

const folder = (id: number, name: string, parentId: number | null = null): Folder => ({
  id,
  name,
  parentId,
  ownerId: 1,
  ownerName: 'Mom',
  fileCount: 0,
  folderCount: 0,
  sizeBytes: 0,
  coverFileIds: [],
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
});

describe('folderSummary', () => {
  it('counts files and subfolders together', () => {
    expect(folderSummary({ fileCount: 0, folderCount: 0 })).toBe('Empty');
    expect(folderSummary({ fileCount: 1, folderCount: 0 })).toBe('1 item');
    expect(folderSummary({ fileCount: 10, folderCount: 2 })).toBe('12 items');
  });
});

describe('folderPaths', () => {
  it('lists parents before children, A to Z, with full paths', () => {
    const list = [
      folder(3, '2026', 2),
      folder(1, 'school'),
      folder(2, 'Trips'),
      folder(4, 'Goa', 3),
      folder(5, '2025', 2),
    ];
    expect(folderPaths(list).map((p) => [p.path, p.depth])).toEqual([
      ['school', 0],
      ['Trips', 0],
      ['Trips / 2025', 1],
      ['Trips / 2026', 1],
      ['Trips / 2026 / Goa', 2],
    ]);
  });

  it('copes with a parent that is missing or a loop', () => {
    const orphan = folder(9, 'Orphan', 42);
    const a = folder(10, 'A', 11);
    const b = folder(11, 'B', 10);
    const paths = folderPaths([orphan, a, b]).map((p) => p.path);
    expect(paths).toContain('Orphan');
    expect(paths).toHaveLength(3);
  });
});

describe('folder activity', () => {
  it('reads as plain sentences', () => {
    expect(describeActivity({ action: 'folder_create', metadata: { folderName: 'Goa' } })).toBe(
      'Created the folder "Goa"',
    );
    expect(
      describeActivity({ action: 'folder_delete', metadata: { folderName: 'Old', files: 3 } }),
    ).toBe('Deleted the folder "Old" (3 files to the Recycle Bin)');
    expect(describeActivity({ action: 'move', metadata: { count: 1, folderName: 'Goa' } })).toBe(
      'Moved 1 file to "Goa"',
    );
    expect(describeActivity({ action: 'move', metadata: { count: 2, folderName: null } })).toBe(
      'Took 2 files out of a folder',
    );
  });
});
