'use strict';

const pinLockout = require('../src/services/pinLockout');
const { euclideanDistance } = require('../src/utils/helpers');

beforeEach(() => pinLockout.reset());

test('allows free attempts, then locks with growing delays', () => {
  const t0 = 1_000_000;
  for (let i = 1; i < pinLockout.FREE_ATTEMPTS; i++) {
    const r = pinLockout.recordFailure(1, t0);
    expect(r.retryAfterSeconds).toBe(0);
    expect(r.attemptsRemaining).toBe(pinLockout.FREE_ATTEMPTS - i);
  }
  expect(pinLockout.recordFailure(1, t0).retryAfterSeconds).toBe(30);
  expect(pinLockout.recordFailure(1, t0).retryAfterSeconds).toBe(60);
  expect(pinLockout.getRetryAfterSeconds(1, t0 + 61_000)).toBe(0);
});

test('lockout is capped at one hour', () => {
  for (let i = 0; i < 30; i++) pinLockout.recordFailure(2, 0);
  expect(pinLockout.getRetryAfterSeconds(2, 0)).toBe(3600);
});

test('success clears state; users are independent', () => {
  for (let i = 0; i < 6; i++) pinLockout.recordFailure(3, 0);
  expect(pinLockout.getRetryAfterSeconds(4, 0)).toBe(0);
  pinLockout.recordSuccess(3);
  expect(pinLockout.getRetryAfterSeconds(3, 0)).toBe(0);
});

test('euclideanDistance', () => {
  expect(euclideanDistance([0, 0], [3, 4])).toBe(5);
  expect(euclideanDistance([1], [1, 2])).toBe(Infinity);
});
