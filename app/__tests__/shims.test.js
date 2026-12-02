/* eslint-env jest, node */
const path = require('path');
const decode = require('decode-uri-component');
const sizeOf = require('image-size');
const ip = require('ip');

describe('decode-uri-component shim', () => {
  it('decodes valid input', () => {
    expect(decode('test%20string')).toBe('test string');
    expect(decode('a+b')).toBe('a b');
    expect(decode('%F0%9F%98%80')).toBe('😀');
  });

  it('keeps invalid sequences and decodes the rest', () => {
    expect(decode('%')).toBe('%');
    expect(decode('%zz%20ok')).toBe('%zz ok');
    expect(decode('%E0%A4%A%20x')).toBe('%E0%A4%A x');
    expect(decode('%ab%20%C2%B1')).toBe('%ab ±');
  });

  it('handles long hostile input quickly', () => {
    const hostile = '%ab'.repeat(50000);
    const start = Date.now();
    expect(decode(hostile)).toBe(hostile);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe('image-size shim', () => {
  it('reads dimensions from a path and a buffer', () => {
    const logo = path.join(__dirname, '../src/assets/images/alphacloudapplogo.png');
    const fromPath = sizeOf(logo);
    expect(fromPath.width).toBeGreaterThan(0);
    expect(sizeOf(require('fs').readFileSync(logo))).toMatchObject({
      width: fromPath.width,
      height: fromPath.height,
    });
  });
});

describe('ip shim', () => {
  it('returns an IPv4 address', () => {
    expect(ip.address()).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  });
});
