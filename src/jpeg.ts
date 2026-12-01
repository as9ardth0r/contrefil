// Lecture de la structure d'un fichier JPEG : segments, tables de quantification,
// dimensions. Rien n'est décodé ici, on lit seulement l'« emballage » du fichier.

export interface JpegInfo {
  isJpeg: boolean;
  width: number;
  height: number;
  progressive: boolean;
  tables: number[][];          // tables de quantification, ordre naturel (64 valeurs)
  quality: number | null;      // qualité estimée façon IJG (1-100)
  standardTables: boolean;     // tables IJG exactes = fichier enregistré par une bibliothèque logicielle
  segments: string[];          // APP0, APP1:Exif, APP1:XMP, APP13:Photoshop, APP11:JUMBF, ...
  xmp: string | null;
}

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

// Tables de base de la norme JPEG (annexe K), ordre naturel
export const IJG_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
export const IJG_CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  ...Array(32).fill(99),
];

export function ijgTable(base: number[], q: number): number[] {
  const s = q < 50 ? 5000 / q : 200 - 2 * q;
  return base.map((b) => Math.min(255, Math.max(1, Math.floor((b * s + 50) / 100))));
}

function estimateQuality(tables: number[][]): { quality: number | null; standard: boolean } {
  const luma = tables[0];
  if (!luma) return { quality: null, standard: false };
  let best = 0, bestErr = Infinity;
  for (let q = 1; q <= 100; q++) {
    const t = ijgTable(IJG_LUMA, q);
    let err = 0;
    for (let i = 0; i < 64; i++) err += Math.abs(t[i]! - luma[i]!);
    if (err < bestErr) { bestErr = err; best = q; }
  }
  const lumaExact = bestErr === 0;
  const chroma = tables[1];
  const chromaExact = !chroma || ijgTable(IJG_CHROMA, best).every((v, i) => v === chroma[i]);
  return { quality: best, standard: lumaExact && chromaExact };
}

export function readJpeg(bytes: Uint8Array): JpegInfo {
  const info: JpegInfo = { isJpeg: false, width: 0, height: 0, progressive: false, tables: [], quality: null, standardTables: false, segments: [], xmp: null };
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return info;
  info.isJpeg = true;
  let p = 2;
  const ascii = (a: number, n: number) => String.fromCharCode(...bytes.subarray(a, Math.min(a + n, bytes.length)));
  while (p + 4 <= bytes.length) {
    if (bytes[p] !== 0xff) { p++; continue; }
    const m = bytes[p + 1]!;
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    if (m === 0xd9 || m === 0xda) break; // fin d'image / début des données compressées
    const len = (bytes[p + 2]! << 8) | bytes[p + 3]!;
    const start = p + 4, end = p + 2 + len;
    if (m >= 0xe0 && m <= 0xef) {
      const n = m - 0xe0;
      const head = ascii(start, 40);
      let label = `APP${n}`;
      if (n === 1 && head.startsWith('Exif')) label += ':Exif';
      else if (n === 1 && head.startsWith('http://ns.adobe.com/xap')) {
        label += ':XMP';
        info.xmp = new TextDecoder().decode(bytes.subarray(start, end));
      } else if (n === 13 && head.startsWith('Photoshop')) label += ':Photoshop';
      else if (n === 14 && head.startsWith('Adobe')) label += ':Adobe';
      else if (n === 11 && (head.includes('JP') || head.includes('jumb') || head.includes('c2pa'))) label += ':JUMBF';
      else if (n === 2 && head.startsWith('ICC_PROFILE')) label += ':ICC';
      info.segments.push(label);
    } else if (m === 0xdb) {
      let q = start;
      while (q < end) {
        const pq = bytes[q]! >> 4, tq = bytes[q]! & 15;
        q++;
        const t = new Array(64);
        for (let i = 0; i < 64; i++) {
          t[ZIGZAG[i]!] = pq ? (bytes[q + 2 * i]! << 8) | bytes[q + 2 * i + 1]! : bytes[q + i]!;
        }
        q += pq ? 128 : 64;
        info.tables[tq] = t;
      }
    } else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      info.height = (bytes[start + 1]! << 8) | bytes[start + 2]!;
      info.width = (bytes[start + 3]! << 8) | bytes[start + 4]!;
      info.progressive = m === 0xc2;
    }
    p = end;
  }
  const e = estimateQuality(info.tables);
  info.quality = e.quality;
  info.standardTables = e.standard;
  return info;
}
