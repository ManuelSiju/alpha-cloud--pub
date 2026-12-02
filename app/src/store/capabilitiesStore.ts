import { create } from 'zustand';
import { getCapabilities, type Capabilities, type CapabilityName } from '../api/system';

interface CapabilitiesState {
  /** undefined: not loaded yet; null: older server without a capability list. */
  caps: Capabilities | null | undefined;
  load: () => Promise<void>;
  reset: () => void;
}

/**
 * What this server supports beyond the core. Screens and buttons for
 * anything missing are hidden rather than failing with an error.
 */
export const useCapabilitiesStore = create<CapabilitiesState>((set) => ({
  caps: undefined,
  load: async () => {
    try {
      set({ caps: await getCapabilities() });
    } catch {
      // Keep what we knew; the next screen focus tries again.
    }
  },
  reset: () => set({ caps: undefined }),
}));

/** True when the server has this feature. Hidden until known; older servers had everything. */
export function useCapability(name: CapabilityName): boolean {
  return useCapabilitiesStore((s) => (s.caps === null ? true : !!s.caps?.[name]?.available));
}
