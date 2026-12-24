// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { describe, expect, test, vi } from 'vite-plus/test';
import * as fs from 'fs';
import * as path from 'path';
import { detectProjectMeta } from '../../packages/core/src/detect.js';

vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
}));

describe('Project Metadata & IDE Configuration', () => {
  test('should detect Next.js React project structure', () => {
    vi.spyOn(fs, 'existsSync').mockReturnValue(true);
    vi.spyOn(fs, 'readFileSync').mockReturnValue(
      JSON.stringify({
        dependencies: {
          react: '^18.0.0',
          next: '^14.0.0',
        },
      }),
    );

    const meta = detectProjectMeta('/projects/app');

    expect(meta.framework).toBe('react');
    expect(meta.metaFramework).toBe('next');
    expect(meta.srcDir).toBe(path.join('/projects/app', 'src'));
  });

  test('should detect Nuxt Vue project structure', () => {
    vi.spyOn(fs, 'existsSync').mockReturnValueOnce(true).mockReturnValueOnce(false);
    vi.spyOn(fs, 'readFileSync').mockReturnValue(
      JSON.stringify({
        dependencies: {
          vue: '^3.0.0',
          nuxt: '^3.0.0',
        },
      }),
    );

    const meta = detectProjectMeta('/projects/vue-app');

    expect(meta.framework).toBe('vue');
    expect(meta.metaFramework).toBe('nuxt');
    expect(meta.srcDir).toBe('/projects/vue-app'); // no src folder simulated
  });
});
