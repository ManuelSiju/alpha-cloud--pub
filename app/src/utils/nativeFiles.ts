import { NativeModules } from 'react-native';

// Bridge to the app's own native module (android/.../downloads/DownloadsModule.kt).

interface AlphaFilesModule {
  enqueue: (url: string, fileName: string, mimeType: string) => Promise<number>;
  deleteCachedFile: (uri: string) => Promise<boolean>;
  copyText: (text: string, sensitive: boolean) => Promise<boolean>;
}

const AlphaFiles: AlphaFilesModule | undefined = NativeModules.AlphaFiles;

export const hasNativeDownloads = !!AlphaFiles;

/** Android Download Manager: system notification, saved to Downloads/Alpha Cloud. */
export function enqueueDownload(url: string, fileName: string, mimeType: string): Promise<number> {
  if (!AlphaFiles) {
    return Promise.reject(new Error('Download Manager not available'));
  }
  return AlphaFiles.enqueue(url, fileName, mimeType);
}

/**
 * Deletes the temporary copy made for an upload, so finished uploads don't
 * keep using phone storage. Native code only deletes inside the app's cache.
 */
export function deleteCachedCopy(uri: string): void {
  if (AlphaFiles && uri.startsWith('file://')) {
    AlphaFiles.deleteCachedFile(uri).catch(() => {});
  }
}

/** Copies to the clipboard; sensitive text (PINs) is hidden from clipboard previews. */
export async function copyText(text: string, sensitive = false): Promise<boolean> {
  if (!AlphaFiles?.copyText) {
    return false;
  }
  try {
    return await AlphaFiles.copyText(text, sensitive);
  } catch {
    return false;
  }
}
