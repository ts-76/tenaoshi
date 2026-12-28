import { expect, test, vi } from 'vite-plus/test';
import { assertMigrationCascade } from '../../packages/overlay/src/react-editor/style-cascade.js';

test('rechecks priority for repeated declarations and overlap for each migration', () => {
  vi.stubGlobal('document', {
    createElement: () => ({ style: { setProperty() {} } }),
  });
  try {
    const property = 'padding-block-start';
    const rule = { file: 'card.css', media: null, selector: 'div' };
    const move = (key: string | string[], important: string[]) =>
      assertMigrationCascade(
        {
          preferred: 'auto',
          width: 800,
          rules: [],
          inlineHas: () => false,
          cssHas: () => false,
          matchedRules: [
            { ...rule, cascade: { properties: [property], important: [] } },
            { ...rule, selector: 'main div', cascade: { properties: [property], important } },
          ],
        },
        { kind: 'tailwind' },
        typeof key === 'string' ? [key] : key,
      );
    expect(() => move('paddingTop', [])).not.toThrow();
    expect(() => move('paddingTop', [property])).toThrow('An important rule (main div)');
    expect(() => move('paddingBottom', [property])).not.toThrow();
    expect(() => move(['color', 'paddingBottom'], ['padding-top'])).not.toThrow();
    expect(() => move(['color', 'paddingBottom'], ['padding'])).toThrow('An important rule');
    expect(() => move(['color', 'padding'], ['padding-bottom'])).toThrow('An important rule');
    expect(() => move(['color', 'paddingTop'], [property])).toThrow('An important rule');
  } finally {
    vi.unstubAllGlobals();
  }
});
