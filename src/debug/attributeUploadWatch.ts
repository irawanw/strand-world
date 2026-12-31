/* attributeUploadWatch.ts - bench-only counter of GPU vertex/index/storage buffer uploads.
 * Purpose: three's Attributes.update() re-uploads a BufferAttribute whenever its version
 *   grew OR its usage is DynamicDrawUsage, on every render() call (main, shadow cascades,
 *   sea mirror and refraction). The post-O1 profile showed updateAttributes / updateBinding
 *   writes in writeBuffer at ~13% of the spawn frame; this module names every buffer that
 *   is written, with its geometry name, attribute name, byte size and the reason.
 * Inputs: a WebGPURenderer whose internal _attributes / _geometries DataMaps exist.
 * Outputs: installAttributeUploadWatch(renderer) wraps those two instance methods once
 *   (bench mode only, from App when config.bench); attributeUploads(reset?) returns the
 *   accumulated rows (sorted by total bytes) and optionally clears them.
 * Invariants: observation only - every call is forwarded with its exact arguments and
 *   return value; zero cost outside bench because it is never installed; a renderer
 *   without those internals (WebGL fallback) is left untouched.
 * How to change safely: if three renames Attributes.update / Geometries.updateAttributes,
 *   the guard below leaves the renderer alone. */
import { DynamicDrawUsage } from 'three';

interface AttributeLike {
  name?: string;
  isInterleavedBufferAttribute?: boolean;
  data?: AttributeLike;
  array?: { byteLength?: number; BYTES_PER_ELEMENT?: number };
  version?: number;
  usage?: number;
  updateRanges?: Array<{ start: number; count: number }>;
}

interface AttrData {
  version?: number;
}

interface AttrsInternal {
  update(attribute: AttributeLike, type: number): void;
  get(attribute: AttributeLike): AttrData;
}

interface GeoLike {
  name?: string;
  type?: string;
  attributes?: Record<string, AttributeLike>;
  index?: AttributeLike | null;
  indirect?: AttributeLike | null;
}

interface GeometriesInternal {
  updateAttributes(renderObject: RenderObjectLike): void;
}

interface RenderObjectLike {
  geometry: GeoLike;
  object?: { name?: string; type?: string };
  material?: { name?: string; type?: string };
}

interface RendererInternals {
  _attributes?: AttrsInternal;
  _geometries?: GeometriesInternal;
}

export interface AttributeUploadRow {
  geo: string;
  attr: string;
  type: string;
  reason: string;
  bytes: number;
  fullBytes: number;
  ranges: number;
  uploads: number;
  totalBytes: number;
}

export interface AttributeUploadReport {
  installed: boolean;
  elapsedMs: number;
  totalUploads: number;
  totalBytes: number;
  rows: AttributeUploadRow[];
}

const TYPE_NAMES: Record<number, string> = { 1: 'vertex', 2: 'index', 3: 'storage', 4: 'indirect' };

let installed = false;
let startedAt = 0;
let totalUploads = 0;
let totalBytes = 0;
let currentGeo = '(outside-geometry)';
let currentNames: Map<object, string> = new Map();
const rows = new Map<string, AttributeUploadRow>();

function resetStats(): void {
  rows.clear();
  totalUploads = 0;
  totalBytes = 0;
  startedAt = performance.now();
}

function uploadBytesOf(attribute: AttributeLike, bufferAttr: AttributeLike): { bytes: number; ranges: number } {
  const ranges = bufferAttr.updateRanges?.length ?? 0;
  const full = bufferAttr.array?.byteLength ?? 0;
  if (ranges === 0) return { bytes: full, ranges };
  const bpe = bufferAttr.array?.BYTES_PER_ELEMENT ?? 1;
  const stride = (bufferAttr as { stride?: number }).stride ?? 1;
  const inter = attribute.isInterleavedBufferAttribute === true ? 1 : stride;
  let bytes = 0;
  for (const r of bufferAttr.updateRanges ?? []) bytes += r.count * bpe * inter;
  return { bytes: Math.min(bytes, full), ranges };
}

function record(attribute: AttributeLike, bufferAttr: AttributeLike, type: number,
  reason: string): void {
  const name = attribute.name || currentNames.get(attribute as object) || '(unnamed)';
  const fullBytes = bufferAttr.array?.byteLength ?? 0;
  const { bytes, ranges } = uploadBytesOf(attribute, bufferAttr);
  const key = `${currentGeo}|${name}|${TYPE_NAMES[type] ?? type}|${fullBytes}|${reason}|${ranges}`;
  let row = rows.get(key);
  if (row === undefined) {
    row = { geo: currentGeo, attr: name, type: TYPE_NAMES[type] ?? String(type), reason,
      bytes, fullBytes, ranges, uploads: 0, totalBytes: 0 };
    rows.set(key, row);
  }
  row.uploads++;
  row.totalBytes += bytes;
  totalUploads++;
  totalBytes += bytes;
}

/** Wrap the renderer's attribute pipeline once; no-op when internals are absent. */
export function installAttributeUploadWatch(renderer: unknown): void {
  if (installed) return;
  const r = renderer as RendererInternals;
  const attrs = r._attributes;
  const geos = r._geometries;
  if (!attrs || !geos || typeof attrs.update !== 'function' || typeof geos.updateAttributes !== 'function') return;
  installed = true;
  resetStats();

  const origUpdateAttributes = geos.updateAttributes;
  geos.updateAttributes = function watchedUpdateAttributes(this: GeometriesInternal,
    renderObject: RenderObjectLike): void {
    const prevGeo = currentGeo;
    const prevNames = currentNames;
    const geo = renderObject.geometry;
    const objName = renderObject.object?.name || renderObject.material?.name || renderObject.material?.type || '';
    currentGeo = geo.name || objName || renderObject.object?.type || geo.type || '(unnamed)';
    const names = new Map<object, string>();
    for (const [key, value] of Object.entries(geo.attributes ?? {})) names.set(value as object, key);
    if (geo.index) names.set(geo.index as object, 'index');
    if (geo.indirect) names.set(geo.indirect as object, 'indirect');
    currentNames = names;
    try {
      origUpdateAttributes.call(this, renderObject);
    } finally {
      currentGeo = prevGeo;
      currentNames = prevNames;
    }
  };

  const origUpdate = attrs.update;
  attrs.update = function watchedUpdate(this: AttrsInternal, attribute: AttributeLike, type: number): void {
    const bufferAttr = attribute.isInterleavedBufferAttribute === true && attribute.data
      ? attribute.data : attribute;
    const data = this.get(attribute);
    const version = bufferAttr.version ?? 0;
    const dynamic = bufferAttr.usage === DynamicDrawUsage;
    const before = data.version;
    if (before === undefined) {
      record(attribute, bufferAttr, type, 'create');
    } else if (before < version || dynamic) {
      const reason = dynamic
        ? (before < version ? `dynamic+version(${before}->${version})` : 'dynamic')
        : `version(${before}->${version})`;
      record(attribute, bufferAttr, type, reason);
    }
    origUpdate.call(this, attribute, type);
  };
}

/** Accumulated upload rows since install / last reset; reset=true clears them first. */
export function attributeUploads(reset = false): AttributeUploadReport {
  if (reset) resetStats();
  const list = [...rows.values()].sort((a, b) => b.totalBytes - a.totalBytes || b.uploads - a.uploads);
  return {
    installed,
    elapsedMs: installed ? +(performance.now() - startedAt).toFixed(1) : 0,
    totalUploads,
    totalBytes,
    rows: list
  };
}
