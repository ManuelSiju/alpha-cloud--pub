/**
 * Sizes in decimal units (1 GB = 1,000,000,000 bytes), the way drive makers
 * label disks and Android shows storage, so a "1 TB" drive reads as 1 TB.
 * Rounded for reading: 100 or more of a unit has no decimals (939 GB),
 * less has one (31.6 GB, 1.4 TB), so 1.43 TB never shows as "1 TB".
 */
export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) {
    return '0 B';
  }
  const k = 1000;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  const value = bytes / Math.pow(k, i);
  const decimals = i === 0 || value >= 100 ? 0 : 1;
  return `${parseFloat(value.toFixed(decimals))} ${sizes[i]}`;
}

/**
 * Name of a server storage tier for people: by role, not disk type.
 * Older servers named them 'SSD' / 'HDD' (and files 'ssd' / 'hdd').
 */
export function storageLabel(name: string): string {
  const n = name.toLowerCase();
  if (n === 'hot' || n === 'ssd') {
    return 'Main storage';
  }
  if (n === 'cold' || n === 'hdd') {
    return 'Archive';
  }
  return name;
}

/** True for the tier new files land on (accent colour in storage bars). */
export function isHotStorage(name: string): boolean {
  return ['hot', 'ssd'].includes(name.toLowerCase());
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Whole calendar days between a date and now (0 = today). */
export function daysAgo(dateStr: string, now = new Date()): number {
  return Math.round((startOfDay(now) - startOfDay(new Date(dateStr))) / DAY_MS);
}

export type Period = 'Today' | 'Yesterday' | 'This Week' | 'Earlier';
export const PERIODS: Period[] = ['Today', 'Yesterday', 'This Week', 'Earlier'];

/** Spec grouping for timelines and logs. */
export function periodOf(dateStr: string, now = new Date()): Period {
  const d = daysAgo(dateStr, now);
  if (d <= 0) {
    return 'Today';
  }
  if (d === 1) {
    return 'Yesterday';
  }
  if (d < 7) {
    return 'This Week';
  }
  return 'Earlier';
}

/** Groups items (already newest-first) into the four spec periods, skipping empty ones. */
export function groupByPeriod<T>(
  items: T[],
  getDate: (item: T) => string,
  now = new Date(),
): { title: Period; data: T[] }[] {
  const groups = new Map<Period, T[]>();
  for (const item of items) {
    const p = periodOf(getDate(item), now);
    groups.set(p, [...(groups.get(p) || []), item]);
  }
  return PERIODS.filter((p) => groups.has(p)).map((p) => ({ title: p, data: groups.get(p)! }));
}

export function formatDate(dateStr: string, now = new Date()): string {
  const d = daysAgo(dateStr, now);
  if (d <= 0) {
    return 'Today';
  }
  if (d === 1) {
    return 'Yesterday';
  }
  if (d < 7) {
    return `${d} days ago`;
  }
  return new Date(dateStr).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** Day header for photo timelines: Today / Yesterday / weekday / full date. */
export function formatDateHeader(dateStr: string, now = new Date()): string {
  const d = daysAgo(dateStr, now);
  if (d <= 0) {
    return 'Today';
  }
  if (d === 1) {
    return 'Yesterday';
  }
  const date = new Date(dateStr);
  if (d < 7) {
    return date.toLocaleDateString('en-IN', { weekday: 'long' });
  }
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

function clock(date: Date): string {
  return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

/** "Just now", "5 min ago", "Today at 2:34 pm", "Yesterday at …", "12 Oct • 14:34". */
export function formatRelative(input: string | number, now = new Date()): string {
  const date = new Date(input);
  const diff = now.getTime() - date.getTime();
  if (diff < 60_000) {
    return 'Just now';
  }
  if (diff < 60 * 60_000) {
    return `${Math.floor(diff / 60_000)} min ago`;
  }
  const d = daysAgo(date.toISOString(), now);
  if (d <= 0) {
    return `Today at ${clock(date)}`;
  }
  if (d === 1) {
    return `Yesterday at ${clock(date)}`;
  }
  return `${date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} • ${clock(date)}`;
}

/** YYYY-MM-DD in local time, for search date filters. */
export function isoDay(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${pad(m)}:${pad(s)}`;
  }
  return `${m}:${pad(s)}`;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function getGridColumns(width: number): number {
  if (width >= 1024) {
    return 5;
  }
  if (width >= 600) {
    return 4;
  }
  return 3;
}

/** Columns of a plug-in disk folder view: medium follows the photo grids. */
export function diskColumns(view: 'list' | 'large' | 'medium' | 'small', width: number): number {
  if (view === 'list') {
    return 1;
  }
  const base = getGridColumns(width);
  if (view === 'large') {
    return Math.max(2, base - 1);
  }
  return view === 'small' ? base + 2 : base;
}

let localIdCounter = 0;

// Unique-per-session ID for client-side queue items. Not cryptographic;
// avoids the `uuid` package, which needs a crypto polyfill on React Native.
export function generateLocalId(): string {
  localIdCounter += 1;
  return `${Date.now().toString(36)}-${localIdCounter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}
