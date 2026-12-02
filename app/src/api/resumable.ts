import { Upload, type DetailedError } from 'tus-js-client/lib.es5/browser/index.js';
import { ApiError, getServerUrl } from './client';
import { authHeaders, isSessionError, sessionLost } from './session';

// Resumable upload (tus protocol) to POST /api/v1/uploads. The file goes up in
// 8 MB pieces. After a dropped connection, an app restart or a retry, the
// server says how much it already has and the upload continues from there.

export const CHUNK_SIZE = 8 * 1024 * 1024;
/** tus retries each failed piece after these waits before giving up (ms). */
export const PIECE_RETRY_DELAYS = [0, 2000, 5000, 15000, 30000, 60000];

export interface ResumableItem {
  id: string;
  uri: string;
  name: string;
  type: string;
  sizeBytes?: number;
  /** Upload into this folder. */
  folderId?: number;
  /** Server address of this upload, kept so it can resume after a restart. */
  uploadUrl?: string;
}

export interface ResumableCallbacks {
  onProgress: (fraction: number) => void;
  onUploadUrl: (url: string) => void;
}

export interface ResumableHandle {
  done: Promise<number | undefined>;
  /** Stops the upload. With terminate, the partial file is deleted on the server. */
  abort: (terminate: boolean) => Promise<void>;
}

function toApiError(err: Error | DetailedError): ApiError {
  const res = (err as DetailedError).originalResponse;
  if (!res) {
    return new ApiError('Network Error');
  }
  let message = err.message;
  let code: string | undefined;
  try {
    const body = JSON.parse(res.getBody());
    message = body.error || message;
    code = body.code;
  } catch {
    // Not JSON; keep tus's message.
  }
  if (isSessionError(res.getStatus(), code)) {
    sessionLost();
  }
  return new ApiError(message, res.getStatus(), code);
}

/** A saved resume address only counts if it is on the server in use now. */
export function usableUploadUrl(saved: string | undefined, endpoint: string): string | null {
  if (!saved) {
    return null;
  }
  const origin = (url: string) => url.match(/^https?:\/\/[^/]+/i)?.[0].toLowerCase();
  return origin(saved) && origin(saved) === origin(endpoint) ? saved : null;
}

export function startResumableUpload(item: ResumableItem, cb: ResumableCallbacks): ResumableHandle {
  const endpoint = `${getServerUrl()}/uploads`;
  let upload: Upload;
  const done = new Promise<number | undefined>((resolve, reject) => {
    upload = new Upload(
      // React Native: tus reads the file through its uri, piece by piece.
      { uri: item.uri, name: item.name, type: item.type, size: item.sizeBytes } as unknown as Blob,
      {
        endpoint,
        uploadUrl: usableUploadUrl(item.uploadUrl, endpoint),
        chunkSize: CHUNK_SIZE,
        retryDelays: PIECE_RETRY_DELAYS,
        // The queue id identifies this file: the server continues or returns
        // the same upload instead of starting a duplicate.
        metadata: {
          filename: item.name,
          filetype: item.type,
          uploadKey: item.id,
          ...(item.folderId ? { folderId: String(item.folderId) } : {}),
        },
        fingerprint: async () => `alpha-cloud-${item.id}`,
        storeFingerprintForResuming: false,
        removeFingerprintOnSuccess: false,
        // The session can be renewed while a long upload runs: read it per piece.
        onBeforeRequest: (req) => {
          for (const [k, v] of Object.entries(authHeaders())) {
            req.setHeader(k, v);
          }
        },
        onProgress: (sent, total) => cb.onProgress(total ? sent / total : 0),
        onUploadUrlAvailable: () => {
          if (upload.url) {
            cb.onUploadUrl(upload.url);
          }
        },
        onSuccess: ({ lastResponse }) => {
          const id = Number(lastResponse.getHeader('X-File-Id'));
          resolve(Number.isFinite(id) && id > 0 ? id : undefined);
        },
        onError: (err) => reject(toApiError(err)),
      },
    );
    upload.start();
  });
  return {
    done,
    abort: (terminate) => upload.abort(terminate),
  };
}
