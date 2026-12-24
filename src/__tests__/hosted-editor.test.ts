// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createServer, request, type Server } from 'node:http';
import { afterEach, expect, test } from 'vite-plus/test';
import WebSocket, { WebSocketServer } from 'ws';
import { TenaoshiServer } from '../../packages/server/src/ws-server.js';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A stand-in dev server: answers "app" and runs its own HMR socket, like Vite. */
async function devServer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-hosted-'));
  fs.writeFileSync(path.join(root, 'App.tsx'), 'export const App = () => <main>A</main>;\n');
  let tenaoshiMiddleware: ((req: any, res: any, next: () => void) => void) | null = null;
  const http: Server = createServer((req, res) => {
    const app = () => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('app');
    };
    if (tenaoshiMiddleware) tenaoshiMiddleware(req, res, app);
    else app();
  });
  const hmr = new WebSocketServer({ noServer: true });
  hmr.on('connection', (ws) => ws.send('hmr-connected'));
  http.on('upgrade', (req, socket, head) => {
    if (new URL(req.url || '/', 'http://localhost').pathname === '/')
      hmr.handleUpgrade(req, socket, head, (ws) => hmr.emit('connection', ws, req));
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const port = (http.address() as any).port as number;
  const tenaoshi = new TenaoshiServer(port, port, DEFAULT_CONFIG, root);
  tenaoshiMiddleware = await tenaoshi.attach(http);
  cleanups.push(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        for (const client of hmr.clients) client.terminate();
        hmr.close();
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  );
  cleanups.push(() => tenaoshi.stop());
  return {
    http,
    tenaoshi,
    port,
    root,
    origin: `http://127.0.0.1:${port}`,
    app: `http://localhost:${port}`,
  };
}

function get(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string; location?: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers: { Connection: 'close', ...headers } }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () =>
        resolve({
          status: res.statusCode!,
          body,
          ...(res.headers.location ? { location: res.headers.location } : {}),
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

/** An open socket, with its first message captured from the start so a greeting is not missed. */
function open(url: string, origin: string): Promise<WebSocket & { first: Promise<string> }> {
  const ws = new WebSocket(url, { origin }) as WebSocket & { first: Promise<string> };
  ws.first = new Promise((resolve) => ws.once('message', (data) => resolve(String(data))));
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

test('attached to a dev server, Tenaoshi serves only its own paths and leaves the app to the server', async () => {
  const { origin } = await devServer();
  const editor = await get(origin + '/__tenaoshi/');
  expect(editor.status).toBe(200);
  expect(editor.body).toContain('"hosted":true');
  expect(editor.body).toContain('"previewUrl":"/"');
  expect((await get(origin + '/__tenaoshi')).status).toBe(200);
  expect((await get(origin + '/__tenaoshi_assets__/unknown.js')).status).toBe(404);
  expect(await get(origin + '/')).toEqual({ status: 200, body: 'app' });
  expect(await get(origin + '/src/App.tsx')).toEqual({ status: 200, body: 'app' });
  expect((await get(origin + '/__tenaoshi/unknown')).status).toBe(404);
  expect((await get(origin + '/__tenaoshi/', { Host: 'evil.test' })).status).toBe(403);
});

test('the editor socket shares the dev server with its HMR socket and still needs the session token', async () => {
  const { origin } = await devServer();
  const token = (await get(origin + '/__tenaoshi/')).body.match(/"token":"([a-f0-9]+)"/)![1];
  const hmr = await open(origin.replace('http', 'ws') + '/', origin);
  expect(await hmr.first).toBe('hmr-connected');
  const editor = await open(origin.replace('http', 'ws') + '/__tenaoshi/ws', origin);
  editor.send(JSON.stringify({ type: 'hello', token }));
  expect(JSON.parse(await editor.first)).toMatchObject({
    type: 'authenticated',
    success: true,
    tailwind: false,
  });
  const stranger = await open(origin.replace('http', 'ws') + '/__tenaoshi/ws', origin);
  const refused = new Promise((resolve) => stranger.once('close', (code) => resolve(code)));
  stranger.send(JSON.stringify({ type: 'hello', token: 'wrong' }));
  expect(await refused).toBe(1008);
  // A page on another origin cannot open the editor socket.
  await expect(
    open(origin.replace('http', 'ws') + '/__tenaoshi/ws', 'http://evil.test'),
  ).rejects.toThrow();
  hmr.close();
  editor.close();
});

test('stopping Tenaoshi leaves the dev server and its HMR socket running', async () => {
  const { origin, tenaoshi } = await devServer();
  await tenaoshi.stop();
  expect(await get(origin + '/')).toEqual({ status: 200, body: 'app' });
  const hmr = await open(origin.replace('http', 'ws') + '/', origin);
  expect(await hmr.first).toBe('hmr-connected');
  hmr.close();
});

test('attached to a dev server, Tenaoshi writes the component registry that the tenaoshi command would', async () => {
  const { root, tenaoshi } = await devServer();
  const registry = JSON.parse(fs.readFileSync(path.join(root, 'tenaoshi-components.json'), 'utf8'));
  expect(registry.buckets.map((bucket: { name: string }) => bucket.name)).toContain('App');
  // Stopping Tenaoshi stops the registry watcher too: a later source change leaves the file as it is.
  await tenaoshi.stop();
  const before = fs.readFileSync(path.join(root, 'tenaoshi-components.json'), 'utf8');
  fs.writeFileSync(path.join(root, 'Other.tsx'), 'export const Other = () => <p>B</p>;\n');
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(fs.readFileSync(path.join(root, 'tenaoshi-components.json'), 'utf8')).toBe(before);
});

test('the Vite plugin stops the editor when Vite closes, even if the server never listened', async () => {
  const { tenaoshiSourceStamping } = await import('../../packages/vite-plugin/src/index.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-close-'));
  cleanups.push(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(root, 'App.tsx'), 'export const App = () => <main>A</main>;\n');
  const plugin = tenaoshiSourceStamping() as any;
  plugin.configResolved({ command: 'serve', root });
  const http = createServer();
  let stops = 0;
  const original = TenaoshiServer.prototype.stop;
  TenaoshiServer.prototype.stop = async function (this: TenaoshiServer) {
    stops++;
    return original.call(this);
  };
  cleanups.push(() => {
    TenaoshiServer.prototype.stop = original;
  });
  plugin.configureServer({
    httpServer: http,
    middlewares: { use() {} },
    config: { server: { port: 0 }, logger: { info() {}, error() {} } },
  });
  await plugin.closeBundle();
  http.emit('close');
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(stops).toBe(1);
});

test('the editor lives on the loopback IP, so scripts in the app on "localhost" cannot reach it', async () => {
  const { origin, app, port } = await devServer();
  // Asked for by name, the editor page is not served: the browser is sent to the IP origin.
  const byName = await get(app + '/__tenaoshi/');
  expect(byName.status).toBe(302);
  expect(byName.location).toBe(`http://127.0.0.1:${port}/__tenaoshi/`);
  expect(byName.body).not.toContain('token');
  // The page that holds the token cannot be embedded as a cross-origin resource.
  const page = await get(origin + '/__tenaoshi/');
  const token = page.body.match(/"token":"([a-f0-9]+)"/)![1];
  // A script in the app has the app's origin. It gets no editor socket on either host, even with the token.
  await expect(open(origin.replace('http', 'ws') + '/__tenaoshi/ws', app)).rejects.toThrow();
  await expect(open(app.replace('http', 'ws') + '/__tenaoshi/ws', app)).rejects.toThrow();
  // The editor's own origin still connects.
  const editor = await open(origin.replace('http', 'ws') + '/__tenaoshi/ws', origin);
  editor.send(JSON.stringify({ type: 'hello', token }));
  expect(JSON.parse(await editor.first)).toMatchObject({ type: 'authenticated', success: true });
  editor.close();
  // The editor moves the hosted preview to "localhost" (see hosted-acceptance).
  expect(page.body).toContain('"hosted":true');
});
