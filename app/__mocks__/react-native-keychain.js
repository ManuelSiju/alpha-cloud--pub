// In-memory stand-in for the Android Keystore in tests.
const store = new Map();

module.exports = {
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly' },
  setGenericPassword: jest.fn(async (username, password, opts = {}) => {
    store.set(opts.service || 'default', { username, password });
    return true;
  }),
  getGenericPassword: jest.fn(async (opts = {}) => store.get(opts.service || 'default') || false),
  resetGenericPassword: jest.fn(async (opts = {}) => store.delete(opts.service || 'default')),
  __store: store,
};
