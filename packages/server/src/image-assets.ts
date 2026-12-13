import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ProjectPaths } from './project-paths.js';

const raster = /\.(?:png|jpe?g|webp|gif|avif)$/i;

// Only expose URL paths for existing public files. Never follow links or write image bytes.
export function scanImages(paths: ProjectPaths) {
  const images: string[] = [];
  let remaining = 5000;
  let limited = false;
  function visit(parts: string[]) {
    const directory = path.join(paths.root, 'public', ...parts);
    if (
      !fs.lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() ||
      paths.resolve(directory) !== directory
    )
      return;
    const handle = fs.opendirSync(directory);
    try {
      for (let entry; (entry = handle.readSync());) {
        if (--remaining < 0 || images.length >= 300) {
          limited = true;
          return;
        }
        const name = entry.name;
        if (
          // Vite decodes public paths with decodeURI, leaving encoded URL delimiters intact.
          /[#%&+,;=$]/.test(name) ||
          name.startsWith('.') ||
          name.toLowerCase() === 'node_modules' ||
          /[\\<>:"|?*]|[. ]$/.test(name)
        )
          continue;
        // Match Vite's internal request prefixes without hiding ordinary @ folders.
        if (parts.length === 0 && (name === '@fs' || name === '@id')) continue;
        if (parts.length === 1 && parts[0] === '@vite' && /^(client|env)/.test(name)) continue;
        const next = [...parts, name];
        if (entry.isDirectory()) {
          if (parts.length < 12) visit(next);
          else limited = true;
        } else if (entry.isFile() && raster.test(name)) {
          const stat = fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false });
          if (stat?.isFile() && stat.nlink === 1)
            images.push(
              '/' + next.map((part) => encodeURIComponent(part).replaceAll('%40', '@')).join('/'),
            );
        }
      }
    } finally {
      handle.closeSync();
    }
  }
  visit([]);
  return { images: images.sort(), limited };
}

export const maxImageBytes = 5 * 1024 * 1024;

function imageFormat(data: Buffer) {
  const text = (start: number, end: number) => data.toString('latin1', start, end);
  if (data.length < 24 || data.length > maxImageBytes) return;
  if (
    data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    text(12, 16) === 'IHDR' &&
    text(data.length - 8, data.length - 4) === 'IEND'
  )
    return 'png';
  if (data.readUIntBE(0, 3) === 0xffd8ff && data.readUInt16BE(data.length - 2) === 0xffd9)
    return 'jpg';
  if (['GIF87a', 'GIF89a'].includes(text(0, 6)) && data.at(-1) === 0x3b) return 'gif';
  if (
    text(0, 4) === 'RIFF' &&
    data.readUInt32LE(4) + 8 === data.length &&
    ['WEBPVP8 ', 'WEBPVP8L', 'WEBPVP8X'].includes(text(8, 16))
  )
    return 'webp';
  const size = data.readUInt32BE();
  if (text(4, 8) === 'ftyp' && size >= 16 && size <= data.length - 8) {
    for (let i = 8; i + 4 <= size; i += 4)
      if (i !== 12 && ['avif', 'avis'].includes(text(i, i + 4))) return 'avif';
  }
}

export function validateImage(name: string, data: Buffer) {
  if (
    !/^[\p{L}\p{N}_-][\p{L}\p{N}_. @-]{0,150}\.(png|jpe?g|webp|gif|avif)$/iu.test(name) ||
    /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name) ||
    Buffer.byteLength(name) > 240
  )
    throw Error(
      'Use a plain image filename with letters, numbers, spaces, dots, underscores or hyphens.',
    );
  if (data.length > maxImageBytes) throw Error('Choose an image up to 5 MiB.');
  if (imageFormat(data) !== path.extname(name).slice(1).toLowerCase().replace('jpeg', 'jpg'))
    throw Error('Image data does not match the file extension.');
}

export function importImage(paths: ProjectPaths, name: string, data: Buffer) {
  validateImage(name, data);
  let dir = paths.root;
  for (const segment of ['public', 'assets']) {
    dir = path.join(dir, segment);
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })) fs.mkdirSync(dir);
    if (!fs.lstatSync(dir).isDirectory() || paths.resolve(dir) !== dir)
      throw Error('Choose a project with a local public/assets directory without links.');
  }
  const file = path.join(dir, name);
  let fd: number;
  try {
    fd = fs.openSync(file, 'wx');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST')
      throw Error('An image with this name already exists. Rename the local file and try again.');
    throw e;
  }
  const created = fs.fstatSync(fd);
  function intact() {
    if (paths.resolve(dir) !== dir) return false;
    const current = fs.lstatSync(file, { throwIfNoEntry: false });
    return (
      current?.ino === created.ino &&
      current.dev === created.dev &&
      current.isFile() &&
      fs.readFileSync(file).equals(data)
    );
  }
  function rollback() {
    if (intact()) fs.unlinkSync(file);
  }
  try {
    fs.writeFileSync(fd, data);
  } catch (e) {
    const current = fs.lstatSync(file, { throwIfNoEntry: false });
    if (current?.ino === created.ino && current.dev === created.dev) fs.unlinkSync(file);
    throw e;
  } finally {
    fs.closeSync(fd);
  }
  return {
    src: '/assets/' + encodeURIComponent(name).replaceAll('%40', '@'),
    rollback,
    verify: () => intact() && fs.lstatSync(file).nlink === 1,
  };
}
