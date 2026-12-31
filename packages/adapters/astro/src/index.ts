// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/**
 * @tenaoshi/adapter-astro — position-based Astro and HTML template edits.
 */

export {
  listAstroElements,
  readAstroClassAt,
  setAstroClassAt,
  setAstroStyleAt,
  astroStyleBinding,
  readAstroStyleAt,
  editAstroStyleAt,
  setAstroTextAt,
} from './template.js';

export { analyzeAstro, astroStructurePath, astroPositions, inAstroExpression } from './source.js';

export { astroStyleBlocks, astroRow, editAstroRow } from './source.js';
export { astroSlotPage, singleAstroSlot } from './source.js';
