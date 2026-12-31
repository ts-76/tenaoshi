export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

// Bound both encoded and decoded sizes before handing a local file to the decoder.
export function checkPng(header: DataView, size: number) {
  if (
    size > 16 * 1024 * 1024 ||
    header.byteLength < 24 ||
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452
  )
    return false;
  const width = header.getUint32(16),
    height = header.getUint32(20);
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 8388608;
}

export function pixelDiff(before: Pixels, after: Pixels) {
  const { width, height } = before;
  if (
    width !== after.width ||
    height !== after.height ||
    before.data.length !== width * height * 4 ||
    after.data.length !== before.data.length
  )
    return null;
  const data = new Uint8ClampedArray(before.data.length);
  let changed = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = before.data,
      b = after.data;
    if (
      a[i + 3] !== b[i + 3] ||
      (a[i + 3] !== 0 && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]))
    ) {
      changed++;
      data[i] = 255;
      data[i + 1] = 32;
      data[i + 2] = 144;
    } else {
      const shade = 24 + Math.round(((b[i] + b[i + 1] + b[i + 2]) * b[i + 3]) / (12 * 255));
      data[i] = data[i + 1] = data[i + 2] = shade;
    }
    data[i + 3] = 255;
  }
  return { data, width, height, changed };
}
