module.exports = {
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
