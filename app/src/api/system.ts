import { apiClient, ApiError } from './client';

/** One optional server feature: whether this server has it, and why (not). */
export interface Capability {
  available: boolean;
  reason: string;
}

/** Features beyond the core, from GET /system/capabilities. */
export interface Capabilities {
  tiering: Capability;
  plugInDisks: Capability;
  diskFormat: Capability;
  fileLock: Capability;
  smart: Capability;
  luks: Capability;
  ups: Capability;
  qbittorrentSwitch: Capability;
  firewallSwitch: Capability;
}

export type CapabilityName = keyof Capabilities;

/** null: the server is older and has no capability list (everything was always on). */
export async function getCapabilities(): Promise<Capabilities | null> {
  try {
    const res = await apiClient.get('/system/capabilities');
    return res.data.capabilities;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}
