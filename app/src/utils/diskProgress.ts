import type { DiskProgress } from '../api/disks';

/** "Backing up · 120 of 900 checked · 30 copied", "Mom is importing · 12 of 40" */
export function progressText(p: DiskProgress): string {
  const of = `${p.done} of ${p.total || '?'}`;
  if (p.kind === 'backup') {
    return `Backing up · ${of} checked${p.copied ? ` · ${p.copied} copied` : ''}`;
  }
  return `${p.by || 'Someone'} is ${p.kind === 'import' ? 'importing' : 'using it'} · ${of}`;
}
