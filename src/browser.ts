// Tout ce qui dépend du navigateur : décodage, recompression, analyse complète d'un fichier.
import exifr from 'exifr';
import { readJpeg } from './jpeg';
import { detectClones } from './clone';
import { buildReport, type Report } from './analyze';
import type { Img } from './pixels';

export interface Analysis {
  report: Report;
  img: Img;
  canvas: HTMLCanvasElement;      // l'image telle qu'analysée (orientation brute du fichier)
  thumbUrl: string | null;
  orientation: number;
  fileName: string;
}

const MAX = 3200; // au-delà, on réduit (photos de 48 Mpx…) : plus rapide, et suffisant pour l'analyse

async function bitmapOf(blob: Blob) {
  try { return await createImageBitmap(blob, { imageOrientation: 'none' } as ImageBitmapOptions); }
  catch { return await createImageBitmap(blob); }
}

function toImg(bmp: ImageBitmap, max = Infinity): { img: Img; canvas: HTMLCanvasElement } {
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * s); canvas.height = Math.round(bmp.height * s);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { img: { w: d.width, h: d.height, data: d.data }, canvas };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

export async function analyzeFile(file: File, step: (msg: string) => void = () => {}): Promise<Analysis> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.(heic|heif)$/i.test(file.name)) throw new Error('Les photos HEIC (iPhone) ne sont pas lisibles par le navigateur. Exportez-la en JPEG, ou envoyez-la-vous par e-mail : elle sera convertie.');

  step('Lecture de la structure du fichier');
  const jpeg = readJpeg(bytes);
  let exif: Record<string, unknown> | null = null, thumbBlob: Blob | null = null;
  try {
    exif = (await exifr.parse(bytes, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, translateValues: false })) ?? null;
    const t = await exifr.thumbnail(bytes);
    if (t) thumbBlob = new Blob([t as BlobPart], { type: 'image/jpeg' });
  } catch { /* métadonnées illisibles : traitées comme absentes */ }

  step('Décodage de l\'image');
  let bmp: ImageBitmap;
  try { bmp = await bitmapOf(file); }
  catch { throw new Error('Ce fichier n\'est pas une image lisible (JPEG, PNG ou WebP).'); }
  const scaled = Math.max(bmp.width, bmp.height) > MAX;
  const { img, canvas } = toImg(bmp, MAX);

  let thumb: Img | null = null, thumbUrl: string | null = null;
  if (thumbBlob) {
    try { const tb = await bitmapOf(thumbBlob); thumb = toImg(tb).img; thumbUrl = URL.createObjectURL(thumbBlob); } catch { /* miniature corrompue */ }
  }

  step('Recherche de zones recopiées');
  await tick();
  const clones = detectClones(img);

  step('Synthèse');
  await tick();
  // Si on a réduit l'image, on compare les dimensions EXIF à l'original, pas à la version réduite
  const report = buildReport({ jpeg, exif, img, thumb, clones, size: scaled ? { w: bmp.width, h: bmp.height } : undefined });
  return { report, img, canvas, thumbUrl, orientation: Number(exif?.Orientation ?? 1), fileName: file.name };
}

/** Carte de compression (ELA) : où l'image réagit différemment à une recompression. */
export async function compressionMap(source: HTMLCanvasElement, quality = 0.9): Promise<HTMLCanvasElement> {
  const blob = await new Promise<Blob>((ok) => source.toBlob((b) => ok(b!), 'image/jpeg', quality));
  const bmp = await createImageBitmap(blob);
  const w = source.width, h = source.height;
  const a = source.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
  const tctx = tmp.getContext('2d', { willReadFrequently: true })!;
  tctx.drawImage(bmp, 0, 0);
  const b = tctx.getImageData(0, 0, w, h).data;
  const out = tctx.createImageData(w, h);
  // Différence brute, puis mise à l'échelle sur le 99e centile pour que la carte soit lisible
  const diff = new Float32Array(w * h);
  const hist = new Uint32Array(766);
  for (let i = 0, k = 0; i < a.length; i += 4, k++) {
    const d = Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
    diff[k] = d; hist[Math.min(765, d)]!++;
  }
  let acc = 0, p99 = 1;
  for (let v = 0; v < 766; v++) { acc += hist[v]!; if (acc >= diff.length * 0.99) { p99 = Math.max(3, v); break; } }
  // Palette : sombre = stable, magenta puis blanc = réagit fort
  for (let k = 0, i = 0; k < diff.length; k++, i += 4) {
    const t = Math.min(1, diff[k]! / p99);
    out.data[i] = 20 + 230 * Math.min(1, t * 1.4);
    out.data[i + 1] = 24 + 220 * Math.max(0, t - 0.55) / 0.45;
    out.data[i + 2] = 36 + 150 * t;
    out.data[i + 3] = 255;
  }
  tctx.putImageData(out, 0, 0);
  return tmp;
}
