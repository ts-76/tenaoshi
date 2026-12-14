import { createHash } from 'node:crypto';
import { expect, test, vi } from 'vite-plus/test';
import { stampDigest } from '../../packages/core/src/stamp-digest.js';

test('HTTP source stamps match Node SHA-256 across UTF-8 and padding boundaries', async () => {
  vi.stubGlobal('crypto', {});
  try {
    for (const stamp of [
      '/開発/プロジェクト/src/カード.tsx:127:9',
      'C:/work/widgets/App.tsx:10:5',
      ...[0, 1, 55, 56, 63, 64, 65, 119, 120, 4096].map((n) => 'a'.repeat(n)),
    ]) {
      expect(await stampDigest(stamp)).toBe(createHash('sha256').update(stamp).digest('hex'));
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
