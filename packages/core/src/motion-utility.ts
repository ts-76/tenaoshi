// Preserve the first utility's public name. Distinct timings use stable names
// so later elements can share them without changing earlier consumers.
export function motionUtility(
  settings: { name: string; duration: number; easing: string; loop: boolean },
  existing?: Record<string, string>,
) {
  const { name, duration, easing, loop } = settings;
  const timing = duration + 'ms ' + easing + (loop ? ' infinite' : '');
  if (!existing?.[name] || existing[name] === timing) return name;
  return name + '-' + timing.replaceAll(' ', '-');
}
