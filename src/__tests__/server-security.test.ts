// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { afterEach, expect, test } from 'vite-plus/test';
import { createServer, get } from 'node:http';
import WebSocket from 'ws';
import { TenaoshiServer } from '../../packages/server/src/ws-server.js';
import { connectLocal } from './ws-client.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

let server: TenaoshiServer;
const port = 7983;
afterEach(async () => {
  await server?.stop();
});

test('rejects outside files on every structural mutation route before reading or writing', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-outside-'));
  const file = path.join(root, 'App.tsx');
  const source = 'const App = () => <div><span>A</span><span>B</span></div>;';
  fs.writeFileSync(file, source);
  try {
    server = new TenaoshiServer(port);
    await server.start();
    const client = await connectLocal(port);
    for (const type of ['insert', 'reorder', 'reparent', 'group', 'ungroup', 'arrange']) {
      const response = new Promise<any>((resolve) =>
        client.once('message', (data) => resolve(JSON.parse(String(data)))),
      );
      client.send(
        JSON.stringify({
          type,
          file,
          transactionId: `escape-${type}`,
          expectedDigest: 'not-used',
          targetId: `${file}:1:19`,
          sourceId: `${file}:1:19`,
          groupId: `${file}:1:19`,
          parentId: `${file}:1:19`,
          elementType: 'rectangle',
          selectedIds: [`${file}:1:19`],
        }),
      );
      expect(await response).toMatchObject({
        type: 'status',
        success: false,
        error: expect.stringContaining('INVALID_PATH'),
      });
      expect(fs.readFileSync(file, 'utf8')).toBe(source);
    }
    client.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test('binds only to loopback and rejects a foreign Host header', async () => {
  server = new TenaoshiServer(port);
  await server.start();
  expect((server as any).server.address().address).toBe('127.0.0.1');
  const client = new WebSocket(`ws://127.0.0.1:${port}`, {
    headers: { Host: `untrusted.example:${port}` },
  });
  const outcome = await new Promise<string>((resolve) => {
    client.on('open', () => resolve('open'));
    client.on('error', () => resolve('rejected'));
  });
  client.terminate();
  expect(outcome).toBe('rejected');
});

test('closes an oversized message without reaching callbacks', async () => {
  server = new TenaoshiServer(port);
  let calls = 0;
  server.onEdit(() => {
    calls++;
  });
  await server.start();
  const client = await connectLocal(port);
  const closed = new Promise<number>((resolve) => client.once('close', resolve));
  client.send('x'.repeat(256 * 1024 + 1));
  expect(await closed).toBe(1009);
  expect(calls).toBe(0);
});

test('does not send broadcasts before authentication', async () => {
  server = new TenaoshiServer(port);
  await server.start();
  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise<void>((resolve) => client.once('open', resolve));
  const received: unknown[] = [];
  client.on('message', (value) => received.push(value));
  server.broadcast({ type: 'tree', file: 'private.tsx' });
  client.send(JSON.stringify({ type: 'hello', token: 'wrong' }));
  await new Promise<void>((resolve) => client.once('close', () => resolve()));
  expect(received).toHaveLength(1);
  expect(String(received[0])).toContain('UNAUTHORIZED');
});

test('rejects an untrusted browser origin during upgrade', async () => {
  server = new TenaoshiServer(port);
  await server.start();
  const client = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'https://untrusted.example' });
  const outcome = await new Promise<string>((resolve) => {
    client.on('open', () => resolve('open'));
    client.on('error', () => resolve('rejected'));
  });
  client.terminate();
  expect(outcome).toBe('rejected');
});

test('blocks mutation callbacks before a session handshake', async () => {
  server = new TenaoshiServer(port);
  let calls = 0;
  server.onEdit(() => {
    calls++;
  });
  await server.start();
  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise<void>((resolve) => client.on('open', resolve));
  const response = new Promise<any>((resolve) =>
    client.once('message', (data) => resolve(JSON.parse(String(data)))),
  );
  client.send(
    JSON.stringify({
      type: 'edit',
      file: 'src/App.tsx',
      line: 1,
      column: 1,
      change: { type: 'text', value: 'Unsafe' },
    }),
  );
  expect((await response).success).toBe(false);
  expect(calls).toBe(0);
  client.terminate();
});

import { trustedRequest } from '../../packages/server/src/session-security.js';

test('a dev server over TLS accepts its own https origin and still refuses others', () => {
  const req = (origin: string, encrypted: boolean) =>
    ({
      headers: { host: 'localhost:5173', origin },
      socket: { encrypted, remoteAddress: '127.0.0.1' },
    }) as any;
  expect(trustedRequest(req('https://localhost:5173', true), 5173)).toBe(true);
  expect(trustedRequest(req('http://localhost:5173', false), 5173)).toBe(true);
  expect(trustedRequest(req('https://localhost:5173', false), 5173)).toBe(false);
  expect(trustedRequest(req('https://evil.test', true), 5173)).toBe(false);
});

test('a local host name needs a loopback connection unless remoteAccess is configured', () => {
  const req = (remoteAddress?: string) =>
    ({ headers: { host: '127.0.0.1:5173' }, socket: { remoteAddress } }) as any;
  for (const address of ['127.0.0.1', '127.8.0.1', '::1', '::ffff:127.0.0.1'])
    expect(trustedRequest(req(address), 5173), address).toBe(true);
  for (const address of [
    '192.168.1.20',
    '::ffff:192.168.1.20',
    'fe80::1',
    '127.0.0.1.example',
    undefined,
  ])
    expect(trustedRequest(req(address), 5173), String(address)).toBe(false);
  const remote = {
    bindAddress: '0.0.0.0',
    allowedHosts: ['127.0.0.1:5173'],
    allowedOrigins: [],
  };
  expect(trustedRequest(req('192.168.1.20'), 5173, remote)).toBe(true);
});

const lan = Object.values(os.networkInterfaces())
  .flat()
  .find((item) => item && !item.internal && item.family === 'IPv4')?.address;

test.skipIf(!lan)(
  'a dev server open to the network keeps the editor on loopback',
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-lan-'));
    const http = createServer();
    server = new TenaoshiServer(0, 0, undefined, root);
    try {
      const handle = await server.attach(http);
      http.on('request', (req, res) => handle(req, res, () => res.end('app')));
      await new Promise<void>((resolve) => http.listen(0, '0.0.0.0', resolve));
      const { port } = http.address() as { port: number };
      const headers = { Host: `127.0.0.1:${port}` };
      const status = (host: string, target: string) =>
        new Promise<number>((resolve, reject) => {
          get({ host, port, path: target, headers }, (res) => {
            res.resume();
            resolve(res.statusCode!);
          }).on('error', reject);
        });
      const socket = async (host: string) => {
        const client = new WebSocket(`ws://${host}:${port}/__tenaoshi/ws`, { headers });
        const outcome = await new Promise<string>((resolve) => {
          client.on('open', () => resolve('open'));
          client.on('error', () => resolve('rejected'));
        });
        client.terminate();
        return outcome;
      };
      expect(await status('127.0.0.1', '/__tenaoshi/')).toBe(200);
      expect(await socket('127.0.0.1')).toBe('open');
      for (const target of ['/__tenaoshi/', '/__tenaoshi/mcp', '/__tenaoshi/api/annotations'])
        expect(await status(lan!, target), target).toBe(403);
      expect(await socket(lan!)).toBe('rejected');
      // The app itself stays reachable, which is what `--host` is for.
      expect(await status(lan!, '/')).toBe(200);
    } finally {
      await server.stop();
      http.closeAllConnections();
      http.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
  15000,
);
