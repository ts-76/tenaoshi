module.exports = {
  turbopack: {
    rules: {
      '*.{js,jsx,tsx}': {
        condition: { all: ['development', { not: 'foreign' }] },
        loaders: [require.resolve('tenaoshi/next-loader')],
      },
    },
  },
  webpack(config, { dev }) {
    if (dev)
      config.module.rules.push({
        test: /\.(?:jsx?|tsx)$/,
        include: __dirname,
        exclude: /[\\/](node_modules|\.next)[\\/]/,
        enforce: 'pre',
        loader: require.resolve('tenaoshi/next-loader'),
      });
    return config;
  },
};
