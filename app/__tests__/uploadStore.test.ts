jest.mock('react-native-mmkv', () => {
  const stores = new Map<string, Map<string, string>>();
  class MMKV {
    private m: Map<string, string>;
    constructor(opts?: { id?: string }) {
      const id = opts?.id ?? 'default';
      if (!stores.has(id)) {
        stores.set(id, new Map());
      }
      this.m = stores.get(id)!;
    }
    getString(k: string) {
      return this.m.get(k);
    }
    set(k: string, v: string) {
      this.m.set(k, String(v));
    }
    clearAll() {
      this.m.clear();
    }
  }
  return { MMKV };
});
jest.mock('react-native-device-info', () => ({ getDeviceName: async () => 'test' }));
jest.mock('../src/utils/haptics', () => ({
  haptic: {
    light: jest.fn(),
    medium: jest.fn(),
    selection: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
    error: jest.fn(),
  },
}));
jest.mock('../src/ui/Toast', () => ({
  toast: { show: jest.fn(), success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
const mockProgress = jest.fn();
const mockDeleted: string[] = [];
jest.mock('../src/utils/nativeFiles', () => ({
  deleteCachedCopy: (uri: string) => mockDeleted.push(uri),
}));
jest.mock('../src/services/foregroundTask', () => ({
  runInForeground: (work: () => Promise<void>) => work(),
  updateForegroundProgress: (...args: unknown[]) => mockProgress(...args),
}));

// Fake resumable upload: each call gets a controllable handle.
type Call = {
  item: { id: string; name: string; uploadUrl?: string; folderId?: number; folderName?: string };
  cb: { onProgress: (f: number) => void; onUploadUrl: (u: string) => void };
  resolve: (id?: number) => void;
  reject: (e: unknown) => void;
  aborted: boolean | null;
};
const mockCalls: Call[] = [];
jest.mock('../src/api/resumable', () => ({
  startResumableUpload: (item: Call['item'], cb: Call['cb']) => {
    const call = { item: { ...item }, cb, aborted: null } as Call;
    const done = new Promise<number | undefined>((resolve, reject) => {
      call.resolve = resolve;
      call.reject = reject;
    });
    mockCalls.push(call);
    return {
      done,
      abort: async (terminate: boolean) => {
        call.aborted = terminate;
        call.reject(Object.assign(new Error('aborted'), { name: 'ApiError' }));
      },
    };
  },
}));

import { ApiError } from '../src/api/client';
import {
  cancelPendingRefresh,
  isTransient,
  uploadErrorMessage,
  useUploadStore,
} from '../src/store/uploadStore';
import { useFilesStore } from '../src/store/filesStore';
import { useNotificationsStore } from '../src/store/notificationsStore';

const file = (name: string) => ({ uri: `file:///${name}`, name, type: 'image/jpeg', size: 1000 });
const flush = () => new Promise((r) => setTimeout(r, 0));
const statuses = () => useUploadStore.getState().items.map((i) => i.status);
async function waitIdle() {
  for (let i = 0; i < 50 && useUploadStore.getState().running; i++) {
    await flush();
  }
}

afterAll(cancelPendingRefresh);

beforeEach(() => {
  mockCalls.length = 0;
  mockProgress.mockReset();
  useUploadStore.setState({ items: [], running: false });
  useNotificationsStore.getState().clear();
});

describe('upload queue', () => {
  it('uploads one file at a time and reports progress to the notification', async () => {
    const before = useFilesStore.getState().version;
    useUploadStore.getState().add([file('a.jpg'), file('b.jpg')]);
    await flush();
    expect(mockCalls).toHaveLength(1); // second waits its turn
    mockCalls[0].cb.onProgress(0.5);
    expect(useUploadStore.getState().items[0].progress).toBe(0.5);
    expect(mockProgress).toHaveBeenLastCalledWith(
      expect.stringMatching(/^Uploading 1 of 2 · 50% · a\.jpg$/),
      0.25,
    );

    mockCalls[0].resolve(11);
    await flush();
    expect(mockCalls).toHaveLength(2);
    mockCalls[1].resolve(12);
    await waitIdle();

    expect(statuses()).toEqual(['done', 'done']);
    expect(useUploadStore.getState().items.map((i) => i.fileId)).toEqual([11, 12]);
    expect(useFilesStore.getState().version).toBe(before + 1);
    expect(useNotificationsStore.getState().items[0].title).toBe('Upload complete');
  });

  it('one failure does not stop the rest; retry continues from the saved upload address', async () => {
    useUploadStore.getState().add([file('a.jpg'), file('b.jpg')]);
    await flush();
    mockCalls[0].cb.onUploadUrl('https://srv/api/v1/uploads/abc');
    mockCalls[0].reject(new ApiError('Network Error'));
    await flush();
    mockCalls[1].resolve(2);
    await waitIdle();

    const [failed] = useUploadStore.getState().items;
    expect(statuses()).toEqual(['error', 'done']);
    expect(failed.retryable).toBe(true);
    expect(failed.error).toMatch(/No connection/);

    useUploadStore.getState().retry(failed.id);
    await flush();
    expect(mockCalls[2].item.uploadUrl).toBe('https://srv/api/v1/uploads/abc');
    expect(mockCalls[2].item.id).toBe(failed.id); // same upload key
    mockCalls[2].resolve(1);
    await waitIdle();
    expect(statuses()).toEqual(['done', 'done']);
  });

  it('cancelling an upload in progress deletes the partial file on the server', async () => {
    useUploadStore.getState().add([file('a.jpg'), file('b.jpg')]);
    await flush();
    const [first, second] = useUploadStore.getState().items;
    useUploadStore.getState().cancel(second.id); // queued: never starts
    useUploadStore.getState().cancel(first.id); // running: aborted with terminate
    await waitIdle();
    expect(mockCalls).toHaveLength(1);
    expect(mockCalls[0].aborted).toBe(true);
    expect(statuses()).toEqual(['cancelled', 'cancelled']);
    expect(useNotificationsStore.getState().items).toHaveLength(0);
  });

  it('auto-resumes connection failures on reopen, but not real errors', async () => {
    useUploadStore.getState().add([file('net.jpg'), file('big.mov')]);
    await flush();
    mockCalls[0].reject(new ApiError('Network Error'));
    await flush();
    mockCalls[1].reject(new ApiError('File is larger than the 4096 MB limit', 413));
    await waitIdle();
    expect(statuses()).toEqual(['error', 'error']);

    useUploadStore.getState().resumePending();
    await flush();
    expect(mockCalls).toHaveLength(3);
    expect(mockCalls[2].item.name).toBe('net.jpg');
    mockCalls[2].resolve(5);
    await waitIdle();
    expect(statuses()).toEqual(['done', 'error']);
  });
});

describe('upload errors', () => {
  it('tells transient problems from permanent ones', () => {
    expect(isTransient(new ApiError('Network Error'))).toBe(true);
    expect(isTransient(new ApiError('Bad gateway', 502))).toBe(true);
    expect(isTransient(new ApiError('Too large', 413))).toBe(false);
    expect(isTransient(new ApiError('Full', 507))).toBe(false);
    expect(isTransient(new ApiError('tus: cannot fetch `file.uri` as Blob'))).toBe(false);
  });

  it('explains errors in plain words', () => {
    expect(uploadErrorMessage(new ApiError('x', 507))).toBe(
      'Server storage is full. Ask the admin to free space.',
    );
    expect(uploadErrorMessage(new ApiError('File is larger than the 4096 MB limit', 413))).toBe(
      'File is larger than the 4096 MB limit',
    );
    expect(uploadErrorMessage(new ApiError('tus: cannot fetch `file.uri` as Blob'))).toBe(
      'The file is no longer on this phone',
    );
  });
});

describe('after an app restart', () => {
  it('restores unfinished uploads (mid-upload ones back in the queue) and drops finished ones', () => {
    const { MMKV } = require('react-native-mmkv');
    new MMKV({ id: 'uploads' }).set(
      'queue',
      JSON.stringify([
        {
          id: 'k1-aaaaaaaa',
          uri: 'file:///a',
          name: 'a.mp4',
          type: 'video/mp4',
          status: 'uploading',
          uploadUrl: 'https://s/u/1',
        },
        {
          id: 'k2-bbbbbbbb',
          uri: 'file:///b',
          name: 'b.jpg',
          type: 'image/jpeg',
          status: 'error',
          retryable: true,
        },
      ]),
    );
    jest.isolateModules(() => {
      const { useUploadStore: fresh } = require('../src/store/uploadStore');
      const items = fresh.getState().items;
      expect(items.map((i: { status: string }) => i.status)).toEqual(['queued', 'error']);
      expect(items[0]).toMatchObject({ uploadUrl: 'https://s/u/1', progress: 0 });
    });
  });
});

describe('resume address', () => {
  it('only reuses a saved upload address on the same server', () => {
    const { usableUploadUrl } = jest.requireActual('../src/api/resumable');
    const endpoint = 'https://alpha.tail1.ts.net/api/v1/uploads';
    expect(usableUploadUrl('https://alpha.tail1.ts.net/api/v1/uploads/abc', endpoint)).toBe(
      'https://alpha.tail1.ts.net/api/v1/uploads/abc',
    );
    expect(usableUploadUrl('https://old-server.ts.net/api/v1/uploads/abc', endpoint)).toBeNull();
    expect(usableUploadUrl(undefined, endpoint)).toBeNull();
  });
});

describe('sign out', () => {
  it('stops uploads and forgets the queue', async () => {
    useUploadStore.getState().add([file('a.jpg'), file('b.jpg')]);
    await flush();
    useUploadStore.getState().reset();
    await waitIdle();
    expect(useUploadStore.getState().items).toEqual([]);
    expect(mockCalls[0].aborted).toBe(true);
  });
});

describe('phone storage', () => {
  it('deletes the temporary copy after upload or cancel, keeps it while a retry is possible', async () => {
    mockDeleted.length = 0;
    useUploadStore.getState().add([file('done.jpg'), file('fail.jpg'), file('drop.jpg')]);
    await flush();
    mockCalls[0].resolve(1);
    await flush();
    mockCalls[1].reject(new ApiError('Network Error'));
    await flush();
    useUploadStore.getState().cancel(useUploadStore.getState().items[2].id);
    await waitIdle();
    expect(mockDeleted).toEqual(['file:///done.jpg', 'file:///drop.jpg']);
  });

  it('uploads into a folder, and offers My Stash if the folder was deleted first', async () => {
    useUploadStore.getState().add([file('a.jpg')], { folderId: 7, folderName: 'Goa trip' });
    await flush();
    expect(mockCalls[0].item).toMatchObject({ folderId: 7, folderName: 'Goa trip' });
    mockCalls[0].reject(new ApiError('That folder no longer exists', 400));
    await waitIdle();

    const [failed] = useUploadStore.getState().items;
    expect(failed.status).toBe('error');
    expect(failed.error).toBe('"Goa trip" was deleted. Retry to upload it to My Stash.');
    expect(failed.folderId).toBeUndefined();

    useUploadStore.getState().retry(failed.id);
    await flush();
    expect(mockCalls[1].item.folderId).toBeUndefined();
    mockCalls[1].resolve(5);
    await waitIdle();
    expect(statuses()).toEqual(['done']);
  });
});
