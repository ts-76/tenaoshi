import type { SvgPoint } from '@tenaoshi/core';

const numberSyntax = /[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/;
const complete = new RegExp('^' + numberSyntax.source + '$');
export function coordinate(value: string | number) {
  return typeof value === 'number' ? value : complete.test(value) ? Number(value) : NaN;
}

// Consume one number at a time. A sign or a second decimal point can
// start the next coordinate without whitespace, but an exponent sign cannot.
export function openPath(value: string): SvgPoint[] | undefined {
  const number = new RegExp(numberSyntax.source, 'y');
  const separator = /[ \t\r\n\f]*,?[ \t\r\n\f]*/y;
  const spaces = /[ \t\r\n\f]*/y;
  let offset = 0;
  function take(token: RegExp) {
    token.lastIndex = offset;
    const match = token.exec(value);
    if (!match) return;
    offset = token.lastIndex;
    return match[0];
  }
  const points: SvgPoint[] = [];
  take(spaces);
  while (offset < value.length) {
    if (points.length >= 256 || value[offset++] !== (points.length ? 'L' : 'M')) return;
    take(spaces);
    const x = Number(take(number));
    take(separator);
    const y = Number(take(number));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    points.push({ x, y });
    take(spaces);
  }
  return points.length >= 2 ? points : undefined;
}
