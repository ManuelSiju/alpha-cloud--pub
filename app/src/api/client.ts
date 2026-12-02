import axios, { AxiosInstance, AxiosError } from 'axios';
import { MMKV } from 'react-native-mmkv';
import DeviceInfo from 'react-native-device-info';
import { applyRenewal, authHeaders, isSessionError, sessionLost } from './session';

const storage = new MMKV({ id: 'api-storage' });

/**
 * Turns what the user types ("alpha-server.your-tailnet.ts.net",
 * "https://alpha-server.your-tailnet.ts.net/") into the API base URL
 * ("https://alpha-server.your-tailnet.ts.net/api/v1").
 */
export function normalizeServerUrl(input: string): string {
  let url = input.trim().replace(/\/+$/, '');
  if (!url) {
    return '';
  }
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  if (!/\/api\/v1$/.test(url)) {
    url = `${url}/api/v1`;
  }
  return url;
}

export function getServerUrl(): string {
  return storage.getString('server_url') || '';
}

export function setServerUrl(input: string): string {
  const url = normalizeServerUrl(input);
  storage.set('server_url', url);
  return url;
}

let cachedDeviceName: string | null = null;

async function getDeviceName(): Promise<string> {
  if (!cachedDeviceName) {
    cachedDeviceName = await DeviceInfo.getDeviceName();
  }
  return cachedDeviceName;
}

interface ApiErrorBody {
  error?: string;
  code?: string;
  details?: Record<string, unknown>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status?: number,
    public code?: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function createClient(): AxiosInstance {
  const client = axios.create({
    timeout: 30000,
    headers: { 'Content-Type': 'application/json' },
  });

  client.interceptors.request.use(async (config) => {
    // Read on every request so a new address applies without restarting.
    const baseURL = getServerUrl();
    if (!baseURL) {
      throw new ApiError('No server address set');
    }
    config.baseURL = baseURL;
    // Who the user is comes from `tailscale serve` on the server, which adds
    // verified Tailscale-User-* headers. The app only labels the device.
    config.headers['Tailscale-Device-Name'] = await getDeviceName();
    // The session from the PIN (2 h, renewed while in use). Without it only
    // whoami and PIN setup work.
    Object.assign(config.headers, authHeaders());
    return config;
  });

  client.interceptors.response.use(
    (response) => {
      applyRenewal(response.headers as Record<string, unknown>);
      return response;
    },
    (error: AxiosError) => {
      const data = error.response?.data as ApiErrorBody | undefined;
      if (isSessionError(error.response?.status, data?.code)) {
        // Ended, revoked ("Sign out all devices") or missing: back to the PIN screen.
        sessionLost();
      }
      return Promise.reject(
        new ApiError(
          data?.error || error.message,
          error.response?.status,
          // ERR_CANCELED marks a request the user cancelled (AbortController).
          data?.code || error.code,
          data?.details,
        ),
      );
    },
  );

  return client;
}

export const apiClient = createClient();

export function isCancelled(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'ERR_CANCELED';
}

export { storage as apiStorage };
