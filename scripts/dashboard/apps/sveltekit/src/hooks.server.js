import { dev } from '$app/environment';

export const handle = ({ event, resolve }) =>
  dev
    ? resolve(event, {
        transformPageChunk: ({ html }) =>
          html.replace('<html lang="ja">', '<html lang="ja" data-tenaoshi-defer>'),
      })
    : resolve(event);
