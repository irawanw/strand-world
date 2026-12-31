// atlas_export.ts - X8 ADDENDUM 8 lab tool: publish the packed atlas layers as the PNG files the
// EXISTING SI loader reads. Off unless ?exportatlas=1; the async IDB reader already has the raw
// RGBA bytes, so this only encodes them. One 5376^2 layer is one atlas_v{n}_*.png file.
export async function publishAtlasPngs(layers: { albedo: ArrayBuffer; nd: ArrayBuffer; vis: ArrayBuffer }): Promise<void> {
  const api: Record<string, (i: number) => string> = {};
  for (const [name, buf] of Object.entries(layers)) {
    const cv = new OffscreenCanvas(5376, 5376);
    const ctx = cv.getContext('2d')!;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(buf), 5376, 5376), 0, 0);
    const blob = await cv.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    api[name] = (i: number): string => {
      const lo = i * 1048576, hi = Math.min(bytes.length, lo + 1048576);
      let s = '';
      for (let k = lo; k < hi; k += 8192) s += String.fromCharCode(...bytes.subarray(k, Math.min(hi, k + 8192)));
      return btoa(s);
    };
    console.log(`[SI] exported atlas_${name}.png ${(bytes.length / 1e6).toFixed(1)} MB`);
  }
  (window as unknown as Record<string, unknown>).__ATLAS_PNG = api;
}
