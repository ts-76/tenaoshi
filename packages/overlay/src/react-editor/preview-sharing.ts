import { measureWidth } from './responsive-diagnostics.js';
import { comparisonUrl } from './responsive-boards.js';
import {
  compareMeasurements,
  type Baseline,
  type Measurement,
  type VerificationArgs,
} from './selection-verification.js';
import type { DeclarationTrace } from '@tenaoshi/core';
import { previewNames, rankDeclarations } from './style-cascade.js';
import { comparisonColors, differsFrom } from './comparison-values.js';
import type { ComparisonSample } from './session.js';
import type { EditorSnapshot, Layer } from './editor-model.js';

export function createPreviewSharing(
  previewUrl: string,
  send: (message: object) => void,
  current: () => EditorSnapshot,
  target: () => HTMLIFrameElement | null,
  compare: (ids: string[]) => Promise<{ samples: ComparisonSample[] } | undefined>,
  inspect: (
    instanceId: string,
    names: string[],
  ) => Promise<{ trace?: DeclarationTrace; computed?: string }>,
  measure: (id: string, properties: string[]) => Promise<Measurement | undefined>,
) {
  const baselines = new Map<string, Baseline>();
  let enabled = false;
  let readyDocument: string | undefined;
  let treeDocument: string | undefined;
  let verifiedDocument: string | undefined;
  let challenge: string | undefined;
  const probes = new Map<string, (id?: string) => void>();
  // A departing page can disappear before its pagehide message is delivered.
  // A fresh nonce also distinguishes concurrent reads on the same WindowProxy.
  async function confirmDocument(post: (message: object) => void) {
    const before = context();
    const expected = verifiedDocument;
    const nonce = crypto.randomUUID();
    const live = await new Promise<boolean | 'timeout'>((resolve) => {
      const timer = setTimeout(() => {
        probes.delete(nonce);
        resolve('timeout');
      }, 1000);
      function finish(id?: string) {
        clearTimeout(timer);
        probes.delete(nonce);
        resolve(!!id && id === expected);
      }
      probes.set(nonce, finish);
      post({ type: 'tenaoshi:verify-document', challenge: nonce });
    });
    // Silence denies this read, but only a conflicting reply proves a
    // document change. A retry must pass its own challenge before reading.
    if (live !== true || context().revision !== before.revision) {
      if (live === false && revision === before.revision) invalidate();
      throw new Error('Preview disconnected or changed. Retry with the current selection.');
    }
  }
  let revision = '';
  let last = '';
  let image: { data: string; capturedAt: number } | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function clearImage() {
    clearTimeout(expiry);
    image = undefined;
  }
  let diagnostic: AbortController | undefined;
  function invalidate() {
    diagnostic?.abort();
    revision = '';
    clearImage();
  }
  function context() {
    const s = current();
    const frame = target();
    if (
      !verifiedDocument ||
      verifiedDocument !== readyDocument ||
      treeDocument !== readyDocument ||
      !enabled ||
      s.connection !== 'ready' ||
      !s.previewReady ||
      !frame?.isConnected
    )
      throw new Error('Preview is not shared or disconnected.');
    const viewport = { width: frame.offsetWidth, height: frame.offsetHeight };
    const key = JSON.stringify([
      s.previewPath,
      s.previewSuffix,
      s.previewScroll,
      viewport,
      s.selectedIds,
      s.selection?.source,
      s.styleRulesRevision,
      s.previewStylesRevision,
    ]);
    if (!revision || key !== last) {
      invalidate();
      revision = crypto.randomUUID();
      last = key;
    }
    return { revision, viewport };
  }
  function read(kind: string, args: { revision?: string; instanceId?: string }) {
    const info = context();
    const s = current();
    const selected = s.selection;
    if (kind === 'tree') {
      const nodes: { instanceId: string; parentId: string | null; tag: string }[] = [];
      let truncated = false;
      function visit(layers: Layer[], parentId: string | null) {
        for (const layer of layers) {
          if (nodes.length >= 300) {
            truncated = true;
            return;
          }
          nodes.push({ instanceId: layer.instanceId, parentId, tag: layer.name.slice(0, 80) });
          visit(layer.children, layer.instanceId);
        }
      }
      visit(s.layers, null);
      return { ...info, nodes, truncated };
    }
    if (kind === 'context') {
      const selection = readSelection();
      return { ...selection, primary: selection.instanceId ? inspectPrimary() : null };
    }
    if (kind === 'selection') return readSelection();
    function readSelection() {
      return {
        ...info,
        selectedIds: s.selectedIds.slice(0, 300),
        count: s.selectedIds.length,
        instanceId:
          selected && s.selectedIds.includes(selected.instanceId) ? selected.instanceId : null,
      };
    }
    if (args.revision !== revision) throw new Error('Stale preview. Call get_selection again.');
    if (kind === 'image') {
      if (!image || Date.now() - image.capturedAt >= 60000)
        throw new Error('No current screenshot. Share an image in Annotations.');
      return { ...info, image: image.data, capturedAt: image.capturedAt };
    }
    if (
      kind !== 'inspect' ||
      !selected ||
      selected.instanceId !== args.instanceId ||
      !s.selectedIds.includes(selected.instanceId)
    )
      throw new Error('Stale or missing selection. Select a layer and call get_selection again.');
    return inspectPrimary();
    function inspectPrimary() {
      if (!selected) return null;
      const { display, width, height, position, fontSize, fontWeight, color, backgroundColor } =
        selected.styles;
      return {
        ...info,
        instanceId: selected.instanceId,
        tag: selected.tag,
        source: selected.source.split(/[\\/]/).pop(),
        rect: selected.rect,
        styles: { display, width, height, position, fontSize, fontWeight, color, backgroundColor },
      };
    }
  }
  async function diagnose(
    args: { revision: string; widths: number[] },
    post: (message: object) => void,
  ) {
    const info = context();
    if (info.revision !== args.revision)
      throw new Error('Stale preview. Call get_selection again.');
    if (diagnostic) throw new Error('A responsive check is already running.');
    const { previewPath, previewSuffix } = current();
    const url = comparisonUrl(previewUrl, previewPath, previewSuffix);
    const controller = new AbortController();
    diagnostic = controller;
    try {
      const results = await Promise.all(
        args.widths.map((width) =>
          measureWidth(url, width, info.viewport.height, controller.signal),
        ),
      );
      await confirmDocument(post);
      if (controller.signal.aborted || context().revision !== info.revision)
        throw new Error('Stale preview. Call get_selection again.');
      return { ...info, results };
    } finally {
      controller.abort();
      diagnostic = undefined;
    }
  }
  async function verifySelection(args: VerificationArgs, post: (message: object) => void) {
    const info = context();
    const selected = current().selection;
    const { instanceId, baselineId } = args;
    if (
      !selected ||
      selected.instanceId !== instanceId ||
      !current().selectedIds.includes(instanceId) ||
      info.revision !== args.revision
    )
      throw new Error('Stale selection. Call get_selection again.');
    const before = baselineId ? baselines.get(baselineId) : undefined;
    if (baselineId && !before) throw new Error('Baseline expired. Call measure_selection again.');
    const properties = before
      ? Object.keys(before.values).filter((name) => !name.startsWith('rect-'))
      : (args.properties ?? []);
    const result = await measure(instanceId, properties);
    if (!result || context().revision !== args.revision)
      throw new Error('Selection unavailable or changed.');
    await confirmDocument(post);
    if (context().revision !== args.revision || current().selection?.instanceId !== instanceId)
      throw new Error('Stale preview. Call get_selection again.');
    // Never emit the page URL or source identity. Retain only requested values.
    const values = Object.fromEntries(
      ['rect-width', 'rect-height', ...properties].map((key) => [key, result.values[key] ?? '']),
    );
    const snapshot = { ...result, values, instanceId, source: selected.source };
    if (before)
      return {
        ...info,
        instanceId,
        baselineId,
        ...compareMeasurements(before, snapshot, args.expected),
      };
    const key = crypto.randomUUID();
    if (baselines.size >= 8) baselines.delete(baselines.keys().next().value!);
    baselines.set(key, snapshot);
    return { ...info, instanceId, baselineId: key, values };
  }
  async function inspectProperty(args: Record<string, string>, post: (message: object) => void) {
    const { instanceId, property, revision: expected } = args;
    const info = context();
    const selected = current().selection;
    if (
      expected !== info.revision ||
      selected?.instanceId !== instanceId ||
      !current().selectedIds.includes(instanceId)
    )
      throw new Error('Stale selection. Call get_selection again.');
    const { trace, computed } = await inspect(instanceId, previewNames(property, selected.styles));
    if (!trace || computed === undefined || context().revision !== expected)
      throw new Error('Property unavailable or selection changed. Call get_selection again.');
    await confirmDocument(post);
    if (context().revision !== expected || current().selection?.instanceId !== instanceId)
      throw new Error('Stale preview. Call get_selection again.');
    const candidates = rankDeclarations(trace).map(({ row, status, reason, score }) => ({
      property: row.property,
      value: row.value,
      important: row.important,
      selector: row.selector,
      file: row.file.split(/[?#]/)[0].split(/[\\/]/).pop(),
      inline: !!row.inline,
      conditions: row.conditions,
      layer: row.layer,
      status,
      reason,
      specificity: score,
    }));
    const winner = candidates.findIndex((c) => c.status === 'Applied');
    return {
      ...info,
      instanceId,
      property,
      computed,
      candidates,
      winnerIndex: winner < 0 ? null : winner,
      uncertain: trace.incomplete || candidates.some((c) => c.status === 'Unknown'),
    };
  }
  async function compareSelection(expected: string, post: (message: object) => void) {
    const info = context();
    if (info.revision !== expected)
      throw new Error('Stale preview. Call get_editor_context again.');
    const ids = [...current().selectedIds];
    if (ids.length < 2 || ids.length > 20) throw new Error('Select 2 to 20 layers in the editor.');
    const result = await compare(ids);
    if (!result || context().revision !== expected)
      throw new Error('Selection changed. Call get_editor_context again.');
    await confirmDocument(post);
    if (context().revision !== expected)
      throw new Error('Stale preview. Call get_editor_context again.');
    const [base, ...others] = result.samples;
    const colors = comparisonColors(result.samples);
    // Never forward layer labels, selector traces or arbitrary CSS properties.
    const properties = ['color', 'background-color', 'font-size', 'row-gap', 'column-gap'];
    for (const edge of ['top', 'right', 'bottom', 'left'])
      properties.push('padding-' + edge, 'margin-' + edge);
    return {
      ...info,
      baselineId: base.id,
      selectedIds: ids,
      properties,
      differences: properties
        .filter((name) => others.some((item) => differsFrom(item, base, name, colors)))
        .map((property) => ({
          property,
          values: result.samples.map((item) => item.values[property]),
        })),
    };
  }
  return {
    invalidate,
    // The iframe WindowProxy survives navigation. Challenge the live bridge
    // on load as well as ready, since either event can arrive first.
    verify(post: (message: object) => void) {
      invalidate();
      verifiedDocument = undefined;
      // Remote HTTP can render the editor without secure-context UUIDs.
      challenge = globalThis.crypto?.randomUUID?.();
      if (!challenge) return;
      post({ type: 'tenaoshi:verify-document', challenge });
    },
    departed(id: string) {
      if (id !== readyDocument) return;
      challenge = undefined;
      verifiedDocument = undefined;
      readyDocument = undefined;
      treeDocument = undefined;
      invalidate();
    },
    ready(id: string) {
      readyDocument = id;
      treeDocument = undefined;
    },
    tree(id: string) {
      treeDocument = id;
    },
    verified(id: string, nonce: string) {
      probes.get(nonce)?.(id);
      if (challenge && nonce === challenge && typeof id === 'string') {
        verifiedDocument = id;
        challenge = undefined;
      }
    },
    enable(value: boolean) {
      baselines.clear();
      enabled = value;
      invalidate();
      send({ type: 'preview-sharing', enabled });
    },
    async answer(
      request: { requestId: string } & (
        | { kind: 'responsive'; args: { revision: string; widths: number[] } }
        | { kind: 'measurement'; args: VerificationArgs }
        | {
            kind: 'property' | 'context' | 'tree' | 'selection' | 'image' | 'inspect' | 'compare';
            args: Record<string, string>;
          }
      ),
      post: (message: object) => void,
    ) {
      const reply = { type: 'preview-answer', requestId: request.requestId };
      try {
        await confirmDocument(post);
        const value =
          request.kind === 'responsive'
            ? await diagnose(request.args, post)
            : request.kind === 'measurement'
              ? await verifySelection(request.args, post)
              : request.kind === 'property'
                ? await inspectProperty(request.args, post)
                : request.kind === 'compare'
                  ? await compareSelection(request.args.revision, post)
                  : read(request.kind, request.args);
        if (new TextEncoder().encode(JSON.stringify(value)).length > 220000)
          throw new Error('Preview response too large.');
        send({ ...reply, value });
      } catch (error) {
        send({ ...reply, error: error instanceof Error ? error.message : 'Preview unavailable.' });
      }
    },
    async capture() {
      const before = context();
      const frame = target()!;
      const data = await captureBoard(frame);
      const capturedAt = Date.now();
      return {
        data,
        approve() {
          if (context().revision !== before.revision || Date.now() - capturedAt >= 60000)
            throw new Error('Preview changed or expired. Capture again.');
          clearImage();
          image = { data, capturedAt };
          expiry = setTimeout(clearImage, 60000 - (Date.now() - capturedAt));
        },
      };
    },
    clearImage,
  };
}

// Crop before attaching the stream to a video. Never fall back to a full tab.
export async function captureBoard(
  frame: HTMLIFrameElement,
  png?: {
    width: number;
    height: number;
    rect?: NonNullable<NonNullable<EditorSnapshot['selection']>['rect']>;
  },
) {
  const crop = (window as Window & { CropTarget?: { fromElement(el: Element): Promise<unknown> } })
    .CropTarget;
  if (!crop || !navigator.mediaDevices?.getDisplayMedia)
    throw new Error('Use Chromium with tab region capture.');
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: false,
    preferCurrentTab: true,
  } as DisplayMediaStreamOptions);
  try {
    const track = stream.getVideoTracks()[0] as MediaStreamTrack & {
      cropTo: (target: unknown) => Promise<void>;
    };
    if (track.getSettings().displaySurface !== 'browser' || !track.cropTo)
      throw new Error('Choose this editor tab.');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let phase = 'preparing the capture region';
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Capture timed out while ' + phase + '.')), 8000);
    });
    try {
      const region = await Promise.race([crop.fromElement(frame), deadline]);
      phase = 'cropping the tab';
      await Promise.race([track.cropTo(region), deadline]);
      phase = 'starting cropped video playback';
      const video = document.createElement('video');
      video.muted = true;
      video.srcObject = stream;
      await Promise.race([video.play(), deadline]);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      if (png) {
        const { width, height, rect = { x: 0, y: 0, width, height } } = png;
        if (
          !video.videoWidth ||
          !video.videoHeight ||
          Math.abs(video.videoWidth / video.videoHeight - width / height) > 0.03 ||
          rect.x < 0 ||
          rect.y < 0 ||
          rect.width <= 0 ||
          rect.height <= 0 ||
          rect.x + rect.width > width ||
          rect.y + rect.height > height
        )
          throw new Error('Fit the whole board and target in view first.');
        const sx = video.videoWidth / width,
          sy = video.videoHeight / height;
        canvas.width = Math.max(1, Math.round(rect.width * sx));
        canvas.height = Math.max(1, Math.round(rect.height * sy));
        ctx.drawImage(
          video,
          rect.x * sx,
          rect.y * sy,
          rect.width * sx,
          rect.height * sy,
          0,
          0,
          canvas.width,
          canvas.height,
        );
        const url = canvas.toDataURL('image/png');
        if (!url.startsWith('data:image/png;')) throw new Error('PNG encoding failed.');
        return url;
      }
      for (let limit = 1280; limit >= 320; limit /= 2) {
        const scale = Math.min(1, limit / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
        if (data && data.length < 200000) return data;
      }
      throw new Error('Image too large.');
    } finally {
      clearTimeout(timeout);
    }
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}
