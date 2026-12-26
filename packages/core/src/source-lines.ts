/** Index LF-delimited lines in UTF-16 code units, with one-based public positions. */
export function indexSourceLines(source: string) {
  const starts = [0];
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }

  return {
    offsetAt(line: number, column: number): number {
      const start = starts[line - 1];
      if (start === undefined || !Number.isInteger(column) || column < 1) return -1;
      const offset = start + column - 1;
      const nextStart = starts[line] ?? source.length + 1;
      return offset < nextStart ? offset : -1;
    },
    positionAt(offset: number): { line: number; column: number } {
      let low = 0;
      let high = starts.length;
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (starts[middle] <= offset) low = middle;
        else high = middle;
      }
      return { line: low + 1, column: offset - starts[low] + 1 };
    },
  };
}
