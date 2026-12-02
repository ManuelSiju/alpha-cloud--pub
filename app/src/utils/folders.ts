import type { Folder } from '../types/models';

/** "Empty", "1 item", "12 items" (files and subfolders together). */
export function folderSummary(folder: Pick<Folder, 'fileCount' | 'folderCount'>): string {
  const n = folder.fileCount + folder.folderCount;
  return n === 0 ? 'Empty' : `${n} item${n === 1 ? '' : 's'}`;
}

/**
 * Full path for each folder, e.g. "Trips / 2026", sorted the way a folder
 * tree reads: parents before their children, names A to Z.
 */
export function folderPaths(folders: Folder[]): { folder: Folder; path: string; depth: number }[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain = (f: Folder): Folder[] => {
    const out: Folder[] = [];
    const seen = new Set<number>();
    for (let cur: Folder | undefined = f; cur && !seen.has(cur.id); ) {
      seen.add(cur.id);
      out.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return out;
  };
  return folders
    .map((folder) => {
      const parts = chain(folder);
      return { folder, parts, path: parts.map((p) => p.name).join(' / '), depth: parts.length - 1 };
    })
    .sort((a, b) => {
      const n = Math.min(a.parts.length, b.parts.length);
      for (let i = 0; i < n; i++) {
        const c = a.parts[i].name.localeCompare(b.parts[i].name, undefined, {
          sensitivity: 'base',
        });
        if (c !== 0) {
          return c;
        }
        if (a.parts[i].id !== b.parts[i].id) {
          return a.parts[i].id - b.parts[i].id;
        }
      }
      return a.parts.length - b.parts.length;
    })
    .map(({ folder, path, depth }) => ({ folder, path, depth }));
}
