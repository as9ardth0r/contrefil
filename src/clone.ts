// Détection de « copier-coller » à l'intérieur d'une même image (outil tampon,
// zone dupliquée pour masquer un défaut).
//
// 1. L'image est réduite (≈480 px) sous 4 « phases » décalées d'un demi-pixel,
//    pour qu'une copie déplacée d'un nombre quelconque de pixels retombe toujours
//    sur des blocs comparables.
// 2. Chaque bloc 8×8 texturé est résumé par ses basses fréquences (DCT), on trie,
//    et on garde les paires quasi identiques. Un vrai clonage donne beaucoup de
//    paires avec le même décalage.
// 3. Vérification en pleine résolution : une vraie copie reproduit aussi le grain
//    de la photo ; un motif qui se répète naturellement (fenêtres, briques) non.
import { gray, type Box, type Img } from './pixels';

export interface CloneMatch { source: Box; copy: Box; blocks: number; shift: [number, number]; score: number }

const B = 8;
const NF = 9;
const ORDER: [number, number][] = [[0, 0], [0, 1], [1, 0], [2, 0], [1, 1], [0, 2], [0, 3], [1, 2], [2, 1]];
const BASIS = ORDER.map(([u, v]) => {
  const t = new Float32Array(B * B);
  for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) {
    t[y * B + x] = Math.cos(((2 * x + 1) * v * Math.PI) / 16) * Math.cos(((2 * y + 1) * u * Math.PI) / 16) / 8;
  }
  return t;
});

const debug = (...a: unknown[]) => { const g = globalThis as { process?: { env?: Record<string, string> } }; if (g.process?.env?.CLONE_DEBUG) console.log(...a); };

/** Réduction par boîtes de taille k×k, en commençant au pixel (ox, oy). */
function shrink(full: Float32Array, W: number, H: number, k: number, ox: number, oy: number) {
  const ki = Math.max(1, Math.floor(k)), kk = ki * ki;
  const w = Math.floor((W - ox - ki) / k) + 1, h = Math.floor((H - oy - ki) / k) + 1;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = oy + Math.round(y * k);
    for (let x = 0; x < w; x++) {
      const x0 = ox + Math.round(x * k);
      let s = 0;
      for (let j = 0; j < ki; j++) { const row = (y0 + j) * W + x0; for (let i = 0; i < ki; i++) s += full[row + i]!; }
      out[y * w + x] = s / kk;
    }
  }
  return { g: out, w, h };
}

export function detectClones(img: Img, maxSide = 480): CloneMatch[] {
  const W = img.w, H = img.h;
  const full = gray(img);
  const k = Math.max(1, Math.max(W, H) / maxSide);
  const half = Math.max(1, Math.round(k / 2));
  // Une seule phase : rapide, et suffisant pour les copies franches.
  // (4 phases décalées attraperaient aussi les décalages « à cheval », mais coûtent 4× plus cher.)
  const phases: [number, number][] = [[0, 0]];
  void half;

  // --- 1. Caractéristiques de tous les blocs texturés, toutes phases confondues
  let cap = 0;
  const shr = phases.map(([ox, oy]) => { const s = shrink(full, W, H, k, ox, oy); cap += Math.max(0, (s.w - B + 1) * (s.h - B + 1)); return { ...s, ox, oy }; });
  const F = new Float32Array(cap * NF);
  const PX = new Float32Array(cap), PY = new Float32Array(cap);
  let n = 0;
  const block = new Float32Array(64);
  for (const { g, w, h, ox, oy } of shr) {
    for (let y = 0; y <= h - B; y++) for (let x = 0; x <= w - B; x++) {
      let s = 0, s2 = 0;
      for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const v = g[(y + j) * w + x + i]!; block[j * B + i] = v; s += v; s2 += v * v; }
      const mean = s / 64;
      if (Math.sqrt(Math.max(0, s2 / 64 - mean * mean)) < 5) continue; // zone unie
      let sxx = 0, syy = 0, sxy = 0;
      for (let j = 0; j < B - 1; j++) for (let i = 0; i < B - 1; i++) {
        const gx = block[j * B + i + 1]! - block[j * B + i]!, gy = block[(j + 1) * B + i]! - block[j * B + i]!;
        sxx += gx * gx; syy += gy * gy; sxy += gx * gy;
      }
      const tr = sxx + syy;
      if (tr > 0 && ((sxx - syy) ** 2 + 4 * sxy * sxy) / (tr * tr) > 0.75) continue; // bord rectiligne
      for (let f = 0; f < NF; f++) { let c = 0; const b = BASIS[f]!; for (let t = 0; t < 64; t++) c += block[t]! * b[t]!; F[n * NF + f] = c; }
      PX[n] = ox + Math.round(x * k); PY[n] = oy + Math.round(y * k);
      n++;
    }
  }
  if (n < 100) return [];

  // --- 2. Tri et recherche de paires
  const Q = 2.5;
  const idx = Array.from({ length: n }, (_, i) => i);
  idx.sort((a, b) => {
    for (let f = 0; f < NF; f++) { const d = Math.round(F[a * NF + f]! / Q) - Math.round(F[b * NF + f]! / Q); if (d) return d; }
    return 0;
  });
  const bin = Math.max(2, Math.round(k));
  const minDist = B * k * 3;
  const votes = new Map<string, { a: number[]; sx: number; sy: number }>();
  for (let p = 0; p < n; p++) {
    const i = idx[p]!;
    for (let q = p + 1; q < Math.min(n, p + 60); q++) {
      const j = idx[q]!;
      let d = 0, e = 0;
      for (let f = 0; f < NF; f++) { const a = F[i * NF + f]!, b = F[j * NF + f]!; d += (a - b) ** 2; if (f) e += a * a + b * b; }
      if (d > 9 + 0.01 * e) continue;
      let dx = PX[j]! - PX[i]!, dy = PY[j]! - PY[i]!, a = i;
      if (Math.hypot(dx, dy) < minDist) continue;
      if (dx < 0 || (dx === 0 && dy < 0)) { dx = -dx; dy = -dy; a = j; }
      const key = `${Math.round(dx / bin)},${Math.round(dy / bin)}`;
      let v = votes.get(key);
      if (!v) votes.set(key, (v = { a: [], sx: 0, sy: 0 }));
      v.a.push(a); v.sx += dx; v.sy += dy;
    }
  }

  const ranked = [...votes.entries()].map(([key, v]) => {
    const [bx, by] = key.split(',').map(Number) as [number, number];
    return { bx, by, v };
  }).sort((p, q) => q.v.a.length - p.v.a.length);
  const positions = phases.length * (W / k) * (H / k);
  const minBlocks = Math.max(60, Math.round(positions * 0.0006));
  debug('blocs', n, 'seuil', minBlocks, ranked.slice(0, 5).map((r) => `${r.bx * bin},${r.by * bin}:${r.v.a.length}`).join(' '));

  const out: CloneMatch[] = [];
  const used = new Set<string>();
  let tried = 0;
  for (const r of ranked) {
    if (out.length >= 4 || tried >= 6 || r.v.a.length < minBlocks / 3) break;
    const key = `${r.bx},${r.by}`;
    if (used.has(key)) continue;
    // Regroupe les cases voisines (un même clonage peut tomber à cheval sur deux cases)
    const merged = { a: [...r.v.a], sx: r.v.sx, sy: r.v.sy };
    for (let ddx = -1; ddx <= 1; ddx++) for (let ddy = -1; ddy <= 1; ddy++) {
      const kk = `${r.bx + ddx},${r.by + ddy}`;
      const o = votes.get(kk);
      if (!o || kk === key || used.has(kk)) continue;
      merged.a.push(...o.a); merged.sx += o.sx; merged.sy += o.sy; used.add(kk);
    }
    used.add(key);
    if (merged.a.length < minBlocks) continue;
    const box = bbox(merged.a, PX, PY, B * k);
    const possible = Math.max(1, phases.length * (box.w / k - B + 1) * (box.h / k - B + 1));
    if (merged.a.length / possible < 0.04) continue; // blocs éparpillés : motif répétitif
    const ex = merged.sx / merged.a.length, ey = merged.sy / merged.a.length;
    tried++;

    // --- 3. Vérification fine : on cherche le décalage exact qui fait correspondre le grain
    let best = { r: -1, dx: 0, dy: 0 };
    const rad = 1;
    for (let ddy = -rad; ddy <= rad; ddy++) for (let ddx = -rad; ddx <= rad; ddx++) {
      const dx = Math.round(ex) + ddx, dy = Math.round(ey) + ddy;
      const c = grainCorrelation(full, W, H, merged.a, PX, PY, B * k, dx, dy);
      if (c > best.r) best = { r: c, dx, dy };
    }
    debug('  candidat', Math.round(ex), Math.round(ey), merged.a.length, 'grain', best.r.toFixed(2));
    if (best.r < 0.5) continue; // seuil strict : mieux vaut rater une retouche qu'accuser à tort
    out.push({ source: box, copy: { ...box, x: box.x + best.dx, y: box.y + best.dy }, blocks: merged.a.length, shift: [best.dx, best.dy], score: best.r });
  }
  return out;
}

function bbox(list: number[], PX: Float32Array, PY: Float32Array, size: number): Box {
  let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
  for (const p of list) { x0 = Math.min(x0, PX[p]!); y0 = Math.min(y0, PY[p]!); x1 = Math.max(x1, PX[p]!); y1 = Math.max(y1, PY[p]!); }
  return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0 + size), h: Math.round(y1 - y0 + size) };
}

/** Corrélation du grain (détail fin hors bords nets) entre la zone source et la zone décalée. */
function grainCorrelation(full: Float32Array, W: number, H: number, list: number[],
  PX: Float32Array, PY: Float32Array, size: number, sx: number, sy: number): number {
  const step = Math.max(1, Math.floor(list.length / 250));
  const ps = Math.max(4, Math.round(size));
  const hp = (x: number, y: number) => {
    let s = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += full[(y + j) * W + x + i]!;
    return full[y * W + x]! - s / 9;
  };
  const vals: number[] = [];
  for (let t = 0; t < list.length; t += step) {
    const x0 = Math.round(PX[list[t]!]!), y0 = Math.round(PY[list[t]!]!);
    for (let y = y0; y < y0 + ps; y += 2) for (let x = x0; x < x0 + ps; x += 2) {
      const xb = x + sx, yb = y + sy;
      if (x < 1 || y < 1 || xb < 1 || yb < 1 || x >= W - 1 || xb >= W - 1 || y >= H - 1 || yb >= H - 1) continue;
      vals.push(hp(x, y), hp(xb, yb));
    }
  }
  if (vals.length < 100) return 0;
  const absv = vals.map(Math.abs).sort((a, b) => a - b);
  const sigma = 1.4826 * absv[absv.length >> 1]! || 1;
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, m = 0;
  for (let i = 0; i < vals.length; i += 2) {
    const a = vals[i]!, b = vals[i + 1]!;
    if (Math.abs(a) > 2.5 * sigma || Math.abs(b) > 2.5 * sigma) continue;
    sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; m++;
  }
  if (m < 50) return 0;
  const cov = sab / m - (sa / m) * (sb / m), va = saa / m - (sa / m) ** 2, vb = sbb / m - (sb / m) ** 2;
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0;
}
