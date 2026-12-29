import { createHandler, StartServer } from '@solidjs/start/server';

export default createHandler(() => (
  <StartServer
    document={(props) => (
      <html lang="ja" {...(import.meta.env.DEV ? { 'data-tenaoshi-defer': '' } : {})}>
        <head>
          <meta charset="utf-8" />
          <title>Studio Board</title>
          {props.assets}
        </head>
        <body>
          <div id="app">{props.children}</div>
          {props.scripts}
        </body>
      </html>
    )}
  />
));
