import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import exifr from 'exifr';
import { readJpeg, ijgTable, IJG_LUMA } from '../src/jpeg';
import { detectClones } from '../src/clone';
import { buildReport } from '../src/analyze';
import type { Img } from '../src/pixels';

const decode = (b: Uint8Array): Img => { const d = jpeg.decode(b, { useTArray: true }); return { w: d.width, h: d.height, data: d.data }; };
const NOW = new Date('2026-12-01T12:00:00');

async function report(name: string) {
  const buf = readFileSync(`public/demo/${name}`);
  const bytes = new Uint8Array(buf);
  const img = decode(bytes);
  const exif = (await exifr.parse(buf, { tiff: true, exif: true, gps: true, xmp: true, translateValues: false })) ?? null;
  const t = await exifr.thumbnail(buf);
  return buildReport({ jpeg: readJpeg(bytes), exif, img, thumb: t ? decode(new Uint8Array(t)) : null, clones: detectClones(img), now: NOW });
}

describe('structure JPEG', () => {
  it('reconnaît une table IJG standard et sa qualité', () => {
    const j = readJpeg(new Uint8Array(readFileSync('public/demo/04-villa-piscine.jpg')));
    expect(j.width).toBe(1080);
    expect(j.quality).toBe(90);
    expect(j.standardTables).toBe(true);
  });
  it('distingue des tables « appareil photo »', () => {
    const j = readJpeg(new Uint8Array(readFileSync('public/demo/01-studio-vue-mer.jpg')));
    expect(j.standardTables).toBe(false);
    expect(j.segments).toContain('APP1:Exif');
  });
  it('table IJG à 50 = table de base', () => { expect(ijgTable(IJG_LUMA, 50)).toEqual(IJG_LUMA); });
});

describe('rapports de la démo', () => {
  it('01 : photo d\'origine, rien de suspect', async () => {
    const r = await report('01-studio-vue-mer.jpg');
    expect(r.level).toBe('nette');
    expect(r.facts.appareil).toBe('Samsung Galaxy S23');
    expect(r.findings.map((f) => f.code)).toContain('gps');
  });
  it('02 : retouchée (clone + miniature + Photoshop)', async () => {
    const r = await report('02-appartement-terrasse.jpg');
    const codes = r.findings.map((f) => f.code);
    expect(r.level).toBe('retouchee');
    expect(codes).toEqual(expect.arrayContaining(['clone', 'miniature', 'logiciel', 'modif']));
    expect(r.thumbDiff).not.toBeNull();
    // la zone qui diffère couvre la grue effacée (haut gauche)
    expect(r.thumbDiff!.x).toBeLessThan(400);
    expect(r.thumbDiff!.y).toBeLessThan(100);
  }, 30000);
  it('03 : ancienne photo', async () => {
    const r = await report('03-maison-jardin.jpg');
    expect(r.level).toBe('douteuse');
    expect(r.findings[0]!.code).toBe('ancienne');
    expect(r.findings[0]!.title).toContain('8 ans');
  });
  it('04 : sans métadonnées, format réseau social', async () => {
    const r = await report('04-villa-piscine.jpg');
    expect(r.level).toBe('douteuse');
    expect(r.findings[0]!.code).toBe('sans-meta');
    expect(r.findings[0]!.detail).toContain('réseau social');
  });
});
