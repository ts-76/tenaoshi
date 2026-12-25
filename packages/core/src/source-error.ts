/** The failures that callers tell apart. Every other failure is only shown, so a plain Error is enough. */
export type SourceErrorCode =
  | 'STALE_DIGEST'
  | 'HISTORY_CONFLICT'
  | 'RECOVERY_CONFLICT'
  | 'PREVIEW_LIMIT'
  | 'GENERATED_RULE';

/** Editor and agent messages start with the code, so it stays in the text as well. */
export class SourceError extends Error {
  constructor(
    readonly code: SourceErrorCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

export const hasErrorCode = (error: unknown, code: SourceErrorCode) =>
  error instanceof SourceError && error.code === code;

/** A failure as JSON. The class does not survive the socket, so the code travels beside the message. */
export interface ErrorReply {
  error: string;
  code?: SourceErrorCode;
}

export function errorReply(error: unknown): ErrorReply {
  return {
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof SourceError && { code: error.code }),
  };
}

/** Restores the error on the receiving side, with the message as it was sent. */
export function replyError({ error, code }: ErrorReply): Error {
  if (!code) return new Error(error);
  const restored = new SourceError(code, '');
  restored.message = error;
  return restored;
}
