import { expect, test } from 'vite-plus/test';
import { PreviewReads } from '../../packages/server/src/preview-reads.js';

test('only the sole sharing editor can answer and losing it cancels in-flight requests', async () => {
  const reads = new PreviewReads();
  type Client = Parameters<typeof reads.receive>[0];
  let requestId = '';
  const editor = {
    send(value: string) {
      requestId = JSON.parse(value).requestId;
    },
  } as Client;
  const other = {} as Client;
  const share = { type: 'preview-sharing', enabled: true };
  reads.receive(editor, share);
  const first = reads.read('selection', {});
  reads.receive(other, { type: 'preview-answer', requestId, value: { wrong: true } });
  reads.receive(editor, { type: 'preview-answer', requestId, value: { correct: true } });
  await expect(first).resolves.toEqual({ correct: true });
  const second = reads.read('tree', {});
  reads.receive(other, share);
  await expect(second).rejects.toThrow(/changed/);
  await expect(reads.read('selection', {})).rejects.toThrow(/Multiple editors/);
  reads.disconnect(other);
  const third = reads.read('image', {});
  reads.disconnect(editor);
  await expect(third).rejects.toThrow(/disconnected/);
  await expect(reads.read('selection', {})).rejects.toThrow(/No shared preview/);
});
