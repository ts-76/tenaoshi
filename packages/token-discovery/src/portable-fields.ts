import type { ComponentDoc } from './components.js';

// JSX numbers normally denote CSS pixels. Preserve unitless properties and custom variables.
const unitless = new Set(
  'animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth'.split(
    ' ',
  ),
);
export function portableFields(doc: ComponentDoc) {
  const axes: Record<string, string[]> = Object.create(null);
  const fields = doc.fields.map(({ property, prop, values }) => {
    const unprefixed = property.replace(/^(?:Webkit|Moz|ms|O)([A-Z])/, (_, letter: string) =>
      letter.toLowerCase(),
    );
    const normalize = (value: string | number) =>
      typeof value === 'number' &&
      value !== 0 &&
      !property.startsWith('--') &&
      property !== 'className' &&
      !unitless.has(unprefixed)
        ? value + 'px'
        : value;
    if (prop) axes[prop] = values.map((v) => v.label).sort();
    return {
      property,
      value: normalize(values[0].value),
      prop,
      choices: prop
        ? Object.fromEntries(values.map((v) => [v.label, normalize(v.value)]))
        : undefined,
    };
  });
  return { axes, fields };
}
