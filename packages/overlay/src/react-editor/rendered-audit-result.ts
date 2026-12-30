type Sample = {
  source: string;
  tag: string;
  size: number;
  threshold: number;
  ratio: number | null;
};
export function readRenderedAudit(data: unknown) {
  if (
    !data ||
    typeof data !== 'object' ||
    !('limited' in data) ||
    typeof data.limited !== 'boolean' ||
    !('samples' in data) ||
    !Array.isArray(data.samples) ||
    data.samples.length > 400
  )
    throw Error('Invalid preview audit');
  const findings: Sample[] = [];
  let checked = 0,
    unresolved = 0;
  for (const sample of data.samples) {
    if (
      !sample ||
      typeof sample.source !== 'string' ||
      sample.source.length > 240 ||
      typeof sample.tag !== 'string' ||
      sample.tag.length > 64 ||
      !Number.isFinite(sample.size) ||
      sample.size <= 0 ||
      ![3, 4.5].includes(sample.threshold) ||
      (sample.ratio !== null &&
        (!Number.isFinite(sample.ratio) || sample.ratio < 1 || sample.ratio > 21))
    )
      throw Error('Invalid preview sample');
    if (sample.ratio === null) unresolved++;
    else checked++;
    if (sample.ratio === null || sample.ratio < sample.threshold || sample.size < 12)
      findings.push(sample);
  }
  findings.sort((a, b) => Number(a.ratio === null) - Number(b.ratio === null));
  return { checked, unresolved, limited: data.limited, findings };
}
