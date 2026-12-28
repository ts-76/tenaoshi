import { expect, test } from 'vite-plus/test';
import { errorReply, hasErrorCode, replyError, SourceError } from '@tenaoshi/core';

function overTheSocket(error: unknown) {
  const payload = JSON.stringify(errorReply(error));
  const received = JSON.parse(payload);
  expect(received).toEqual(expect.objectContaining({ error: expect.any(String) }));
  return replyError(received);
}

test('keeps the code and the full message of a failure sent as JSON', () => {
  const received = overTheSocket(new SourceError('STALE_DIGEST', 'App.tsx changed.'));
  expect(received.message).toBe('STALE_DIGEST: App.tsx changed.');
  expect(hasErrorCode(received, 'STALE_DIGEST')).toBe(true);
  expect(hasErrorCode(received, 'PREVIEW_LIMIT')).toBe(false);
});

test('does not read a code from the text of another failure', () => {
  const error = new Error('STALE_DIGEST: quoted in a message');
  expect(errorReply(error)).toEqual({ error: error.message });
  expect(hasErrorCode(overTheSocket(error), 'STALE_DIGEST')).toBe(false);
  expect(errorReply('not an Error')).toEqual({ error: 'not an Error' });
});
