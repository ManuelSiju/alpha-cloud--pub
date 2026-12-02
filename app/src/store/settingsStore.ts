import { create } from 'zustand';
import { MMKV } from 'react-native-mmkv';
import type { FontSizePref } from '../theme/typography';

const storage = new MMKV({ id: 'settings' });

export type ThemePref = 'dark' | 'light' | 'system';

/** How long the app may stay in the background before it asks for the PIN again. */
export const LOCK_TIMEOUTS = [
  { label: 'Immediately', ms: 0 },
  { label: '30 seconds', ms: 30_000 },
  { label: '1 minute', ms: 60_000 },
  { label: '5 minutes', ms: 300_000 },
  { label: '15 minutes', ms: 900_000 },
] as const;

/** How a plug-in disk folder is shown. */
export type DiskView = 'list' | 'large' | 'medium' | 'small';
export const DISK_VIEWS: DiskView[] = ['list', 'large', 'medium', 'small'];

export interface Settings {
  themePref: ThemePref;
  fontSize: FontSizePref;
  reduceMotion: boolean;
  haptics: boolean;
  lockTimeoutMs: number;
  biometrics: boolean;
  onboardingDone: boolean;
  diskView: DiskView;
}

const DEFAULTS: Settings = {
  themePref: 'dark',
  fontSize: 'normal',
  reduceMotion: false,
  haptics: true,
  lockTimeoutMs: 30_000,
  biometrics: true,
  onboardingDone: false,
  diskView: 'medium',
};

function load(): Settings {
  let saved: Partial<Settings> = {};
  try {
    saved = JSON.parse(storage.getString('settings') || '{}');
  } catch {
    saved = {};
  }
  const merged = { ...DEFAULTS, ...saved };
  if (!LOCK_TIMEOUTS.some((t) => t.ms === merged.lockTimeoutMs)) {
    merged.lockTimeoutMs = DEFAULTS.lockTimeoutMs;
  }
  if (!DISK_VIEWS.includes(merged.diskView)) {
    merged.diskView = DEFAULTS.diskView;
  }
  return merged;
}

interface SettingsState extends Settings {
  update: (patch: Partial<Settings>) => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...load(),
  update: (patch) => {
    set(patch);
    const { update: _ignored, ...values } = get();
    storage.set('settings', JSON.stringify(values));
  },
}));
