// Assemble tous les indices en un rapport lisible, en français clair.
import type { JpegInfo } from './jpeg';
import type { CloneMatch } from './clone';
import { components, type Box, type Img } from './pixels';

export type Severity = 'grave' | 'doute' | 'info';
export type Level = 'retouchee' | 'douteuse' | 'nette';

export interface Finding {
  code: string;
  severity: Severity;
  title: string;
  detail: string;
  layer?: 'clones' | 'miniature' | 'compression';
}

export interface Facts {
  appareil: string | null;
  prise: Date | null;
  modifiee: Date | null;
  logiciel: string | null;
  gps: { lat: number; lon: number } | null;
  dimensions: string;
  qualite: number | null;
  format: string;
}

export interface Report {
  level: Level;
  headline: string;
  findings: Finding[];
  facts: Facts;
  clones: CloneMatch[];
  thumbDiff: Box | null;
}

export const LEVEL_TEXT: Record<Level, string> = {
  retouchee: 'Photo retouchée',
  douteuse: 'À vérifier',
  nette: 'Rien de suspect',
};

// Logiciels de retouche ou de génération repérables dans les métadonnées
const EDITORS: [RegExp, string][] = [
  [/photoshop/i, 'Adobe Photoshop'], [/lightroom/i, 'Adobe Lightroom'], [/gimp/i, 'GIMP'],
  [/affinity/i, 'Affinity Photo'], [/snapseed/i, 'Snapseed'], [/picsart/i, 'PicsArt'],
  [/canva/i, 'Canva'], [/facetune/i, 'Facetune'], [/meitu/i, 'Meitu'], [/photoroom/i, 'PhotoRoom'],
  [/pixelmator/i, 'Pixelmator'], [/paint\.net/i, 'Paint.NET'], [/fotor/i, 'Fotor'], [/luminar/i, 'Luminar'],
];
const AI: [RegExp, string][] = [
  [/trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia/i, 'marquée « créée par IA » (norme IPTC)'],
  [/firefly/i, 'Adobe Firefly'], [/dall[\s·-]?e|openai/i, 'DALL·E / OpenAI'], [/midjourney/i, 'Midjourney'],
  [/stable[\s-]?diffusion|automatic1111|comfyui/i, 'Stable Diffusion'], [/imagen|gemini/i, 'Google Imagen'],
];

/** Compare la miniature intégrée à l'image réelle. Renvoie la zone qui diffère, ou null. */
export function compareThumbnail(img: Img, thumb: Img): { differs: boolean; score: number; box: Box | null } {
  // Réduit l'image à la taille de la miniature
  const tw = thumb.w, th = thumb.h;
  const ratioImg = img.w / img.h, ratioTh = tw / th;
  if (Math.abs(ratioImg - ratioTh) > 0.05) return { differs: true, score: 1, box: null }; // cadrage différent
  const small = new Float32Array(tw * th * 3);
  const sx = img.w / tw, sy = img.h / th;
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let yy = Math.floor(y * sy); yy < Math.floor((y + 1) * sy); yy++) for (let xx = Math.floor(x * sx); xx < Math.floor((x + 1) * sx); xx++) {
      const p = (yy * img.w + xx) * 4; r += img.data[p]!; g += img.data[p + 1]!; b += img.data[p + 2]!; n++;
    }
    small[(y * tw + x) * 3] = r / n; small[(y * tw + x) * 3 + 1] = g / n; small[(y * tw + x) * 3 + 2] = b / n;
  }
  // Différence par cases de 4×4 pixels de miniature
  const C = 4, gw = Math.floor(tw / C), gh = Math.floor(th / C);
  const diff = new Float32Array(gw * gh);
  let total = 0;
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let s = 0;
    for (let y = gy * C; y < (gy + 1) * C; y++) for (let x = gx * C; x < (gx + 1) * C; x++) {
      const p = (y * tw + x) * 3, q = (y * tw + x) * 4;
      s += Math.abs(small[p]! - thumb.data[q]!) + Math.abs(small[p + 1]! - thumb.data[q + 1]!) + Math.abs(small[p + 2]! - thumb.data[q + 2]!);
    }
    diff[gy * gw + gx] = s / (C * C * 3);
    total += diff[gy * gw + gx]!;
  }
  const mean = total / diff.length;
  const mask = new Uint8Array(diff.length);
  for (let i = 0; i < diff.length; i++) if (diff[i]! > Math.max(18, mean * 4)) mask[i] = 1;
  const comps = components(mask, gw, gh);
  if (!comps.length || comps[0]!.n < 2) return { differs: false, score: mean, box: null };
  // Englobe les zones qui diffèrent
  let x0 = gw, y0 = gh, x1 = 0, y1 = 0;
  for (const c of comps.filter((c) => c.n >= 2)) { x0 = Math.min(x0, c.box.x); y0 = Math.min(y0, c.box.y); x1 = Math.max(x1, c.box.x + c.box.w); y1 = Math.max(y1, c.box.y + c.box.h); }
  const kx = img.w / tw * C, ky = img.h / th * C;
  return { differs: true, score: mean, box: { x: Math.round(x0 * kx), y: Math.round(y0 * ky), w: Math.round((x1 - x0) * kx), h: Math.round((y1 - y0) * ky) } };
}

const fmtDate = (d: Date) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

function yearsBetween(a: Date, b: Date) { return (b.getTime() - a.getTime()) / (365.25 * 86400000); }

export interface Inputs {
  jpeg: JpegInfo;
  exif: Record<string, unknown> | null;
  img: Img;
  thumb: Img | null;
  clones: CloneMatch[];
  now?: Date;
  size?: { w: number; h: number }; // dimensions réelles du fichier si l'image analysée a été réduite
}

export function buildReport({ jpeg, exif, img, thumb, clones, now = new Date(), size }: Inputs): Report {
  const W = size?.w ?? img.w, H = size?.h ?? img.h;
  const f: Finding[] = [];
  const e = exif ?? {};
  const str = (k: string) => (typeof e[k] === 'string' ? (e[k] as string).trim() : null);
  const date = (k: string) => (e[k] instanceof Date && !isNaN((e[k] as Date).getTime()) ? (e[k] as Date) : null);

  const make = str('Make'), model = str('Model');
  const appareil = model ? (make && !model.toLowerCase().includes(make.toLowerCase()) ? `${capital(make)} ${model}` : model) : make;
  const prise = date('DateTimeOriginal') ?? date('CreateDate');
  const modifiee = date('ModifyDate');
  const logiciel = str('Software') ?? str('CreatorTool') ?? str('ProcessingSoftware');
  const lat = typeof e.latitude === 'number' ? e.latitude : null, lon = typeof e.longitude === 'number' ? e.longitude : null;
  const exifW = Number(e.ExifImageWidth ?? e.PixelXDimension ?? 0), exifH = Number(e.ExifImageHeight ?? e.PixelYDimension ?? 0);
  const allText = [JSON.stringify(e), jpeg.xmp ?? ''].join(' ');
  const hasMeta = !!(make || model || prise);

  // --- Images générées par IA
  const ai = AI.find(([re]) => re.test(allText));
  if (ai) f.push({ code: 'ia', severity: 'grave', title: 'Image générée par intelligence artificielle',
    detail: `Les métadonnées indiquent une création par IA (${ai[1]}). Ce n'est pas une vraie photo du bien.` });
  if (jpeg.segments.includes('APP11:JUMBF')) f.push({ code: 'c2pa', severity: 'info', title: 'Certificat d\'origine (C2PA) présent',
    detail: 'L\'image contient un « certificat de contenu » qui retrace sa fabrication. Il peut être lu sur contentcredentials.org/verify.' });

  // --- Clonage
  for (const c of clones) {
    f.push({ code: 'clone', severity: 'grave', title: 'Zone recopiée ailleurs dans l\'image', layer: 'clones',
      detail: `Un morceau de ${Math.round(c.source.w)} × ${Math.round(c.source.h)} pixels a été dupliqué ${dist(c.shift)} plus loin, jusqu'au grain de la photo. C'est la trace typique de l'outil « tampon », utilisé pour masquer un défaut (fissure, tache, objet gênant).` });
  }

  // --- Miniature intégrée
  let thumbDiff: Box | null = null;
  if (thumb) {
    const t = compareThumbnail(img, thumb);
    if (t.differs) {
      thumbDiff = t.box;
      f.push({ code: 'miniature', severity: 'grave', title: 'La miniature cachée ne montre pas la même image', layer: 'miniature',
        detail: t.box
          ? 'L\'appareil range une petite vignette de la photo d\'origine dans le fichier. Ici, elle diffère de l\'image affichée à l\'endroit encadré : quelque chose a été modifié après la prise de vue.'
          : 'La vignette d\'origine rangée dans le fichier n\'a pas le même cadrage que l\'image : la photo a été recadrée ou remplacée après la prise de vue.' });
    }
  }

  // --- Logiciel
  const editeur = logiciel ? EDITORS.find(([re]) => re.test(logiciel)) : undefined;
  if (editeur) f.push({ code: 'logiciel', severity: 'doute', title: `Passée par ${editeur[1]}`,
    detail: `Le fichier a été enregistré avec ${logiciel}. Ça peut être un simple recadrage ou une correction de lumière, mais aussi une vraie retouche.` });
  if (prise && modifiee && modifiee.getTime() - prise.getTime() > 86400000 * 2) f.push({ code: 'modif', severity: 'doute', title: 'Modifiée longtemps après la prise de vue',
    detail: `Prise le ${fmtDate(prise)}, fichier modifié le ${fmtDate(modifiee)}.` });

  // --- Ancienneté
  if (prise) {
    const age = yearsBetween(prise, now);
    if (age > 2) f.push({ code: 'ancienne', severity: 'doute', title: `Photo prise il y a ${Math.floor(age)} ans`,
      detail: `D'après l'appareil, elle date du ${fmtDate(prise)}${appareil ? ` (${appareil})` : ''}. Le bien a pu changer depuis : demandez des photos récentes, ou une visite.` });
    else if (prise.getTime() > now.getTime() + 86400000) f.push({ code: 'futur', severity: 'doute', title: 'Date de prise de vue dans le futur',
      detail: `L'appareil indique le ${fmtDate(prise)} : son horloge était fausse, ou la date a été trafiquée.` });
  }

  // --- Métadonnées absentes, recadrage
  if (!hasMeta) f.push({ code: 'sans-meta', severity: 'doute', title: 'Aucune information d\'appareil photo',
    detail: `Date, appareil et lieu ont été effacés. C'est le cas des images passées par un réseau social, une messagerie, une capture d'écran… ou récupérées sur un autre site. Impossible de savoir quand ni par qui la photo a été prise.${[1080, 2048, 1600, 960].includes(Math.max(W, H)) ? ` Sa taille (${W} × ${H}) correspond d'ailleurs à un format de réseau social.` : ''}` });
  if (exifW && exifH && (Math.abs(exifW - W) > 2 || Math.abs(exifH - H) > 2) && !(Math.abs(exifW - H) <= 2 && Math.abs(exifH - W) <= 2)) {
    f.push({ code: 'recadree', severity: 'doute', title: 'Recadrée ou redimensionnée',
      detail: `L'appareil a enregistré une image de ${exifW} × ${exifH}, le fichier fait ${W} × ${H}. Une partie de la scène a peut-être été coupée.` });
  }
  if (hasMeta && jpeg.standardTables && !editeur) f.push({ code: 'reenregistree', severity: 'info', title: 'Réenregistrée par un logiciel',
    detail: `La compression (qualité ${jpeg.quality}) est celle d'un logiciel standard, pas celle d'un appareil photo : le fichier a été ouvert puis réenregistré au moins une fois.`, layer: 'compression' });

  // --- Informations utiles
  if (lat !== null && lon !== null) f.push({ code: 'gps', severity: 'info', title: 'Lieu de prise de vue enregistré',
    detail: `Coordonnées ${lat.toFixed(5)}, ${lon.toFixed(5)}. Comparez avec l'adresse annoncée.` });

  const grave = f.some((x) => x.severity === 'grave');
  const doute = f.some((x) => x.severity === 'doute');
  const level: Level = grave ? 'retouchee' : doute ? 'douteuse' : 'nette';
  const headline = grave
    ? 'Cette image a été modifiée après la prise de vue.'
    : doute
      ? 'Rien de truqué n\'est prouvé, mais certains points méritent une question au vendeur.'
      : 'Aucune trace de retouche trouvée. Ça ne garantit pas tout : comparez toujours avec une visite.';

  const order: Record<Severity, number> = { grave: 0, doute: 1, info: 2 };
  f.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    level, headline, findings: f, clones, thumbDiff,
    facts: {
      appareil, prise, modifiee, logiciel, gps: lat !== null && lon !== null ? { lat, lon } : null,
      dimensions: `${W} × ${H}`, qualite: jpeg.quality, format: jpeg.isJpeg ? (jpeg.progressive ? 'JPEG progressif' : 'JPEG') : 'autre',
    },
  };
}

function capital(s: string) { return s.charAt(0).toUpperCase() + s.slice(1); }
function dist([dx, dy]: [number, number]) { const d = Math.round(Math.hypot(dx, dy)); return `${d} pixels`; }
