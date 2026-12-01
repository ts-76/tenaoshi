import { expect, test } from 'vitest';
import { VERSION, tenaoshiSourceStamping, TenaoshiServer } from '../index.js';
import packageInfo from '../../package.json';

test('exports are defined', () => {
  expect(VERSION).toBe(packageInfo.version);
  expect(tenaoshiSourceStamping).toBeDefined();
  expect(TenaoshiServer).toBeDefined();
});
