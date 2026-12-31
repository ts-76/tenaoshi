import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ReactRefreshRspackPlugin } from '@rspack/plugin-react-refresh';
import { rspack } from '@rspack/core';
import { RspackDevServer } from '@rspack/dev-server';
import { createRsbuild } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';

const [bundler, mode] = process.argv.slice(2);
const dev = mode === 'development';
const port = Number(process.env.PORT);
const host = '127.0.0.1';
const entry = './src/main.jsx';
const template = './index.html';
const rules = dev
  ? [
      {
        test: /\.jsx?$/,
        include: join(process.cwd(), 'src'),
        enforce: 'pre',
        loader: createRequire(import.meta.url).resolve('tenaoshi/next-loader'),
      },
    ]
  : [];
if (bundler === 'rspack') {
  const compiler = rspack({
    entry,
    mode,
    devtool: dev ? 'source-map' : false,
    plugins: [
      new rspack.HtmlRspackPlugin({ template }),
      ...(dev ? [new ReactRefreshRspackPlugin()] : []),
    ],
    experiments: { css: true },
    resolve: { extensions: ['.jsx', '.js'] },
    module: {
      rules: [
        ...rules,
        { test: /\.css$/, type: 'css' },
        {
          test: /\.jsx$/,
          loader: 'builtin:swc-loader',
          options: {
            jsc: {
              parser: { syntax: 'ecmascript', jsx: true },
              transform: { react: { runtime: 'automatic', development: dev, refresh: dev } },
            },
          },
        },
      ],
    },
  });
  if (dev)
    await new RspackDevServer(
      {
        host,
        port,
        allowedHosts: [host],
        hot: true,
        static: false,
        client: { webSocketURL: { hostname: host, port } },
      },
      compiler,
    ).start();
  else
    await new Promise((resolve, reject) =>
      compiler.run((error, stats) =>
        compiler.close(() => {
          if (error || stats?.hasErrors())
            reject(error ?? Error(stats.toString({ all: false, errors: true })));
          else resolve();
        }),
      ),
    );
} else {
  const rs = await createRsbuild({
    rsbuildConfig: {
      mode,
      source: { entry: { index: entry } },
      html: { template },
      plugins: [pluginReact()],
      server: { host, port, strictPort: true },
      tools: { rspack: { module: { rules }, devtool: dev ? 'source-map' : false } },
    },
  });
  if (dev) await rs.startDevServer();
  else await rs.build();
}
