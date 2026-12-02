const mockStart = jest.fn();
jest.mock('react-native-background-actions', () => ({
  __esModule: true,
  default: {
    start: (...a: unknown[]) => mockStart(...a),
    isRunning: () => false,
    updateNotification: async () => {},
  },
}));
jest.mock('react-native-mmkv', () => ({
  MMKV: class {
    getString() {
      return undefined;
    }
    set() {}
  },
}));
jest.mock('react-native-device-info', () => ({ getDeviceName: async () => 'test' }));
jest.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 30 },
  PermissionsAndroid: { request: jest.fn(), PERMISSIONS: {} },
}));

import { runInForeground } from '../src/services/foregroundTask';

describe('runInForeground', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockStart.mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it('runs the work inside the service when Android starts it', async () => {
    mockStart.mockImplementation(async (task: () => Promise<void>) => {
      task();
    });
    const work = jest.fn(async () => {});
    await runInForeground(work);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('still runs the work (once) when Android silently refuses the service', async () => {
    mockStart.mockResolvedValue(undefined); // service never calls the task
    const work = jest.fn(async () => {});
    const done = runInForeground(work);
    await Promise.resolve();
    await Promise.resolve();
    jest.advanceTimersByTime(3000);
    await done;
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('runs the work if starting the service throws, and never twice', async () => {
    let late: (() => Promise<void>) | undefined;
    mockStart.mockImplementation(async (task: () => Promise<void>) => {
      late = task;
      throw new Error('not allowed');
    });
    const work = jest.fn(async () => {});
    await runInForeground(work);
    await late?.(); // the service starting late must not repeat the work
    expect(work).toHaveBeenCalledTimes(1);
  });
});
