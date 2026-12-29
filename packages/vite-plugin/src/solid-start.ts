import { extname, relative } from 'node:path';

// SolidStart 2.2 passes a pick list to its route compiler. Only the page
// component and its CSS share the original JSX input verified in dev.
export function isSolidStartPage(root: string, file: string, query: string): boolean {
  const ext = extname(file);
  return (
    (ext === '.jsx' || ext === '.tsx') &&
    relative(root, file).replaceAll('\\', '/').startsWith('src/routes/') &&
    query === 'pick=default&pick=$css&lang' + ext
  );
}
