export type Dock = 'left' | 'right';
export type PreviewSplit = 'single' | 'horizontal' | 'vertical';
export type PanelName = 'layers' | 'properties';

export interface WorkspaceArrangement {
  layers: { shown: boolean; width: number; dock: Dock };
  properties: { shown: boolean; width: number; dock: Dock };
  compact: PanelName | null;
  split: PreviewSplit;
}

export interface NamedLayout {
  id: string;
  name: string;
  arrangement: WorkspaceArrangement;
}

export const layoutWidths = {
  layers: { defaultSize: 224, minSize: 176, maxSize: 320 },
  properties: { defaultSize: 288, minSize: 244, maxSize: 360 },
};

export const defaultArrangement: WorkspaceArrangement = {
  layers: { shown: true, width: layoutWidths.layers.defaultSize, dock: 'left' },
  properties: { shown: true, width: layoutWidths.properties.defaultSize, dock: 'right' },
  compact: null,
  split: 'single',
};

export const layoutPresets: NamedLayout[] = [
  { id: 'editing', name: 'Editing layout', arrangement: defaultArrangement },
  {
    id: 'review',
    name: 'Review layout',
    arrangement: {
      ...defaultArrangement,
      layers: { ...defaultArrangement.layers, shown: false },
      split: 'horizontal',
    },
  },
  {
    id: 'preview',
    name: 'Preview layout',
    arrangement: {
      ...defaultArrangement,
      layers: { ...defaultArrangement.layers, shown: false },
      properties: { ...defaultArrangement.properties, shown: false },
    },
  },
];

export function validArrangement(value: unknown): value is WorkspaceArrangement {
  if (!value || typeof value !== 'object') return false;
  const arrangement = value as WorkspaceArrangement;
  return (
    (arrangement.split === 'single' ||
      arrangement.split === 'horizontal' ||
      arrangement.split === 'vertical') &&
    (arrangement.compact === null ||
      arrangement.compact === 'layers' ||
      arrangement.compact === 'properties') &&
    (['layers', 'properties'] as const).every((key) => {
      const panel = arrangement[key];
      const { minSize, maxSize } = layoutWidths[key];
      return (
        typeof panel?.shown === 'boolean' &&
        (panel.dock === 'left' || panel.dock === 'right') &&
        Number.isInteger(panel.width) &&
        panel.width >= minSize &&
        panel.width <= maxSize
      );
    })
  );
}

export function validNamedLayouts(value: unknown): value is NamedLayout[] {
  return (
    Array.isArray(value) &&
    value.length <= 16 &&
    new Set(value.map((item) => item?.id)).size === value.length &&
    value.every(
      (layout) =>
        typeof layout?.id === 'string' &&
        /^saved-[\w-]{1,80}$/.test(layout.id) &&
        typeof layout.name === 'string' &&
        layout.name.trim().length > 0 &&
        layout.name.length <= 50 &&
        validArrangement(layout.arrangement),
    )
  );
}
