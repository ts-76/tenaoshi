import { memo, useSyncExternalStore } from 'react';
import { Icon, type IconType } from '@astryxdesign/core/Icon';
import {
  Box,
  ChevronRight,
  Eye,
  EyeOff,
  Frame,
  GripVertical,
  Heading,
  Image,
  LayoutList,
  Link2,
  List,
  ListOrdered,
  Lock,
  LockOpen,
  MousePointer2,
  Type,
} from 'lucide-react';
import { layerDisplayName, type Layer, type LayerDropPosition } from './editor-model.js';
import { message, type Language } from './language.js';
import type { useLayerReorder } from './layer-reorder.js';
import type { EditorSession } from './session.js';

// Saving and reordering change controls on every row, but their glyphs usually stay the same.
const LayerIcon = memo(Icon);

const sectionTag = /^(article|aside|footer|header|main|nav|section)$/;
const graphicTag = /^(circle|defs|ellipse|g|line|path|polygon|polyline|rect|use)$/;

function layerIcon(tag: string): IconType {
  if (/^h[1-6]$/.test(tag)) return Heading;
  if (/^(p|span|strong|em|label|summary)$/.test(tag)) return Type;
  if (tag === 'a') return Link2;
  if (/^(img|picture|svg|video)$/.test(tag)) return Image;
  if (tag === 'ul' || tag === 'menu') return List;
  if (tag === 'ol') return ListOrdered;
  if (tag === 'button' || tag === 'input') return MousePointer2;
  if (sectionTag.test(tag)) return Frame;
  return Box;
}

interface LayerRowProps {
  editor: EditorSession;
  layer: Layer;
  language: Language;
  layerKey: string;
  depth: number;
  open: boolean;
  filtering: boolean;
  locked: boolean;
  hidden: boolean;
  blocked: boolean;
  invisible: boolean;
  previewReady: boolean;
  saving: boolean;
  movable: boolean;
  peers?: string[];
  toggle(id: string): void;
  reorder: ReturnType<typeof useLayerReorder>['actions'];
  dragging: boolean;
  dragged: boolean;
  drop?: LayerDropPosition;
}

const Selected = 1;
const Primary = 2;
const Hovered = 4;

export const LayerRow = memo(function LayerRow({
  editor,
  layer,
  language,
  layerKey,
  depth,
  open,
  filtering,
  locked,
  hidden,
  blocked,
  invisible,
  previewReady,
  saving,
  movable,
  peers,
  toggle,
  reorder,
  dragging,
  dragged,
  drop,
}: LayerRowProps) {
  const t = (english: string) => message(language, english);
  const id = layer.instanceId;
  // A primitive snapshot keeps unrelated session changes from rerendering this row.
  const highlight = useSyncExternalStore(editor.subscribe, () => {
    const { selectedIds, selection, hovered } = editor.getSnapshot();
    return (
      (selectedIds.includes(id) ? Selected : 0) |
      (selection?.instanceId === id ? Primary : 0) |
      (hovered === id ? Hovered : 0)
    );
  });
  const selected = Boolean(highlight & Selected);
  const primary = Boolean(highlight & Primary);
  const hovered = Boolean(highlight & Hovered);
  const label = layerDisplayName(layer);
  return (
    <div
      className="layer-row"
      data-selected={selected}
      data-hovered={hovered}
      data-layer-id={layer.instanceId}
      data-concealed={invisible}
      data-dragged={dragged}
      data-drop={drop}
      data-section={depth < 3 && sectionTag.test(layer.name)}
      data-graphic={graphicTag.test(layer.name)}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!invisible) editor.openContextMenu({ x: event.clientX, y: event.clientY }, layer);
      }}
      onPointerEnter={() => {
        if (!dragging && !invisible) editor.hover(layer);
      }}
      onPointerLeave={() => {
        if (!dragging) editor.hover();
      }}
    >
      {layer.children.length ? (
        <button
          type="button"
          className="layer-disclosure"
          aria-expanded={open}
          aria-label={t(open ? 'Collapse' : 'Expand') + ' ' + label}
          disabled={filtering}
          onClick={() => toggle(layerKey)}
        >
          <LayerIcon icon={ChevronRight} size="xsm" aria-hidden="true" />
        </button>
      ) : (
        <span className="layer-spacer" aria-hidden="true" />
      )}
      <button
        type="button"
        className="layer-select"
        disabled={invisible || !previewReady}
        aria-pressed={selected}
        data-primary={primary}
        aria-keyshortcuts={peers ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
        onKeyDown={peers ? (event) => reorder.keyboard(event, layer.instanceId, peers) : undefined}
        onClick={(event) => editor.select(layer, event.shiftKey)}
        title={label}
      >
        <LayerIcon
          icon={layer.autoLayout ? LayoutList : layerIcon(layer.name)}
          size="sm"
          className="layer-type"
          aria-hidden="true"
        />
        <span className="layer-label">{label}</span>
      </button>
      {(['locked', 'hidden'] as const).map((key) => {
        const lock = key === 'locked';
        const active = lock ? locked : hidden;
        const affected = lock ? blocked : invisible;
        const action = lock ? (active ? t('Unlock') : t('Lock')) : active ? t('Show') : t('Hide');
        const hint = lock ? t('Editing lock') : t('Preview only · keeps layout');
        return (
          <button
            type="button"
            key={key}
            className="layer-toggle"
            aria-label={action + ' ' + label}
            aria-pressed={active}
            data-affected={affected}
            title={action + ' ' + label + ' · ' + hint}
            disabled={saving}
            onClick={() => editor.toggleLayer(id, key)}
          >
            <LayerIcon
              icon={lock ? (active ? Lock : LockOpen) : active ? EyeOff : Eye}
              size="xsm"
              aria-hidden="true"
            />
          </button>
        );
      })}
      {movable && (
        <span
          className="layer-grip"
          aria-hidden="true"
          title="Drag to move layer"
          onPointerDown={(event) => reorder.start(event, layer.instanceId)}
          onPointerMove={reorder.move}
          onPointerUp={reorder.end}
          onPointerCancel={reorder.cancel}
          onLostPointerCapture={reorder.cancel}
        >
          <LayerIcon icon={GripVertical} size="xsm" />
        </span>
      )}
    </div>
  );
});
