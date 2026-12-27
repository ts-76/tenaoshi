export function imagePath(url: string) {
  try {
    return { url, path: decodeURIComponent(url) };
  } catch {
    return { url, path: url };
  }
}
