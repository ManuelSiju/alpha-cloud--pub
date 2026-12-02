import { FONT_SIZE_MULTIPLIER, INTER, textStyle } from '../src/theme/typography';

describe('typography', () => {
  it('uses the locked phone sizes from the spec', () => {
    expect(textStyle('body', 390, 'normal').fontSize).toBe(14);
    expect(textStyle('small', 390, 'normal').fontSize).toBe(13);
    expect(textStyle('h1', 390, 'normal').fontSize).toBe(24);
  });

  it('switches to tablet sizes from 480px wide', () => {
    expect(textStyle('body', 479, 'normal').fontSize).toBe(14);
    expect(textStyle('body', 480, 'normal').fontSize).toBe(16);
    expect(textStyle('h1', 800, 'normal').fontSize).toBe(28);
  });

  it('keeps the user preference within ±15%', () => {
    expect(Math.min(...Object.values(FONT_SIZE_MULTIPLIER))).toBe(0.85);
    expect(Math.max(...Object.values(FONT_SIZE_MULTIPLIER))).toBe(1.15);
    expect(textStyle('body', 390, 'small').fontSize).toBe(12);
    expect(textStyle('body', 390, 'large').fontSize).toBe(16);
  });

  it('derives line height and picks the Inter face by weight', () => {
    const s = textStyle('body', 390, 'normal');
    expect(s.lineHeight).toBe(Math.round(14 * 1.6));
    expect(s.fontFamily).toBe(INTER['400']);
    expect(textStyle('body', 390, 'normal', '700').fontFamily).toBe('Inter-Bold');
    expect(textStyle('h2', 390, 'normal').fontFamily).toBe('Inter-SemiBold');
  });
});
