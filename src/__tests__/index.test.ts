// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { expect, test } from 'vite-plus/test';
import { VERSION, tenaoshiSourceStamping, TenaoshiServer } from '../index.js';
import packageInfo from '../../package.json';

test('exports are defined', () => {
  expect(VERSION).toBe(packageInfo.version);
  expect(tenaoshiSourceStamping).toBeDefined();
  expect(TenaoshiServer).toBeDefined();
});
