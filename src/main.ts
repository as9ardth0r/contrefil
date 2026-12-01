import '@fontsource/bricolage-grotesque/600.css';
import '@fontsource/bricolage-grotesque/800.css';
import '@fontsource/public-sans/400.css';
import '@fontsource/public-sans/700.css';
import './style.css';
import { analyzeFile, compressionMap, type Analysis } from './browser';
import { LEVEL_TEXT, type Finding } from './analyze';

const $ = <T extends HTMLElement = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector<T>(s)!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const app = $('#app');

const DEMOS = [
  { file: '01-studio-vue-mer.jpg', label: 'Studio vue mer' },
  { file: '02-appartement-terrasse.jpg', label: 'Appartement avec terrasse' },
  { file: '03-maison-jardin.jpg', label: 'Maison avec jardin' },
  { file: '04-villa-piscine.jpg', label: 'Villa avec piscine' },
];

// ------------------------------------------------------------------ Accueil
function renderWelcome() {
  app.innerHTML = `
  <section class="welcome">
    <div class="pitch">
      <h1>Cette photo d'annonce dit‑elle la vérité&nbsp;?</h1>
      <p class="lede">Un mur fissuré effacé, une grue gommée du paysage, une photo prise il y a dix ans, une piscine collée d'une autre maison… Contrefil examine la photo comme le ferait un expert et vous explique ce qu'il trouve, simplement.</p>
      <label class="drop" id="drop">
        <span class="drop-title">Déposez une photo d'annonce</span>
        <span class="drop-sub">ou cliquez pour la choisir · JPEG de préférence, tel que téléchargé</span>
      </label>
      <div class="demos">
        <p>Ou essayez avec une annonce d'exemple :</p>
        <div class="demo-list">${DEMOS.map((d) => `<button class="demo" data-demo="${d.file}"><img src="/demo/${d.file}" alt="" loading="lazy"><span>${d.label}</span></button>`).join('')}</div>
      </div>
    </div>
    <figure class="hero" id="hero">
      <div class="hero-frame">
        <img src="/demo/accueil-retouche.jpg" alt="Façade d'immeuble retouchée" class="hero-base">
        <div class="lens" id="lens"><img src="/demo/accueil-original.jpg" alt="" id="lens-img"></div>
      </div>
      <figcaption>Sous la loupe, la photo d'origine : la grue de chantier et la tache d'humidité ont été effacées de l'annonce.</figcaption>
    </figure>
  </section>
  <section class="how">
    <h2>Ce que Contrefil regarde</h2>
    <dl>
      <div><dt>Les zones recopiées</dt><dd>L'outil « tampon » laisse une trace : le même morceau d'image, jusqu'au grain, à deux endroits.</dd></div>
      <div><dt>La miniature cachée</dt><dd>Le téléphone glisse une petite vignette de la photo d'origine dans le fichier. Si elle ne correspond plus, l'image a été modifiée.</dd></div>
      <div><dt>La date et l'appareil</dt><dd>Une photo de 2017 prise avec un vieux téléphone, pour une annonce de 2026 ? On vous le dit.</dd></div>
      <div><dt>Les logiciels et l'IA</dt><dd>Photoshop, Snapseed, image générée par intelligence artificielle : ces traces se lisent dans le fichier.</dd></div>
    </dl>
    <p class="note">Une capture d'écran ou une image passée par une messagerie perd la plupart de ces indices. Téléchargez la photo directement depuis l'annonce quand c'est possible.</p>
  </section>`;
  $('#drop').addEventListener('click', () => $('#pick').click());
  startLens();
}

let lensStop: (() => void) | null = null;
function startLens() {
  lensStop?.();
  const frame = $('.hero-frame'), lens = $('#lens'), img = $<HTMLImageElement>('#lens-img');
  const R = () => lens.offsetWidth / 2;
  let auto = true, raf = 0, t0 = performance.now();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const place = (fx: number, fy: number) => {
    const w = frame.clientWidth, h = frame.clientHeight, r = R();
    const x = fx * w, y = fy * h;
    lens.style.transform = `translate(${x - r}px, ${y - r}px)`;
    img.style.width = `${w}px`; img.style.height = `${h}px`;
    img.style.transform = `translate(${-(x - r)}px, ${-(y - r)}px)`;
  };
  // Parcours : la grue, puis la tache sur le mur
  const path = [[0.2, 0.12], [0.36, 0.1], [0.5, 0.14], [0.62, 0.68], [0.62, 0.68], [0.2, 0.12]];
  const loop = (now: number) => {
    if (!auto) return;
    const T = 9000, p = ((now - t0) % T) / T * (path.length - 1);
    const i = Math.floor(p), f = p - i, ease = f * f * (3 - 2 * f);
    const a = path[i]!, b = path[i + 1]!;
    place(a[0]! + (b[0]! - a[0]!) * ease, a[1]! + (b[1]! - a[1]!) * ease);
    raf = requestAnimationFrame(loop);
  };
  if (reduce) place(0.32, 0.12); else raf = requestAnimationFrame(loop);
  const move = (e: PointerEvent) => {
    auto = false; cancelAnimationFrame(raf);
    const rc = frame.getBoundingClientRect();
    place((e.clientX - rc.left) / rc.width, (e.clientY - rc.top) / rc.height);
  };
  frame.addEventListener('pointermove', move);
  frame.addEventListener('pointerleave', () => { if (!reduce) { auto = true; t0 = performance.now(); raf = requestAnimationFrame(loop); } });
  lensStop = () => { auto = false; cancelAnimationFrame(raf); };
}

// ------------------------------------------------------------------ Analyse
async function run(file: File) {
  lensStop?.();
  app.innerHTML = `<section class="working"><div class="spinner" aria-hidden="true"></div><p id="step">Ouverture de la photo</p><p class="small">${esc(file.name)}</p></section>`;
  try {
    const a = await analyzeFile(file, (m) => { const s = document.getElementById('step'); if (s) s.textContent = m; });
    renderReport(a);
  } catch (e) {
    app.innerHTML = `<section class="error"><h1>Impossible d'examiner ce fichier</h1><p>${esc((e as Error).message)}</p><button class="btn" id="again">Choisir une autre photo</button></section>`;
    $('#again').addEventListener('click', () => $('#pick').click());
  }
}

async function runDemo(name: string) {
  const blob = await (await fetch(`/demo/${name}`)).blob();
  run(new File([blob], name, { type: 'image/jpeg' }));
}

const SEV_LABEL: Record<Finding['severity'], string> = { grave: 'Preuve de retouche', doute: 'À vérifier', info: 'Bon à savoir' };
type Layer = 'photo' | 'clones' | 'miniature' | 'compression';

function renderReport(a: Analysis) {
  const r = a.report;
  const has = { clones: r.clones.length > 0, miniature: !!a.thumbUrl };
  const fmt = (d: Date | null) => d ? d.toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : '—';
  app.innerHTML = `
  <section class="report level-${r.level}">
    <div class="report-head">
      <p class="chip">${LEVEL_TEXT[r.level]}</p>
      <h1>${esc(r.headline)}</h1>
      <p class="file">${esc(a.fileName)}</p>
    </div>
    <div class="report-grid">
      <div class="viewer">
        <div class="layers" role="tablist" aria-label="Affichage">
          <button role="tab" data-layer="photo" aria-selected="true">Photo</button>
          ${has.clones ? '<button role="tab" data-layer="clones" aria-selected="false">Zones recopiées</button>' : ''}
          ${has.miniature ? '<button role="tab" data-layer="miniature" aria-selected="false">Miniature d\'origine</button>' : ''}
          <button role="tab" data-layer="compression" aria-selected="false">Carte de compression</button>
        </div>
        <div class="stage" id="stage"></div>
        <p class="layer-help" id="layer-help"></p>
      </div>
      <aside class="side">
        <ol class="findings">
          ${r.findings.length ? r.findings.map((f) => `
            <li class="finding ${f.severity}">
              <p class="sev">${SEV_LABEL[f.severity]}</p>
              <h2>${esc(f.title)}</h2>
              <p>${esc(f.detail)}</p>
              ${f.layer && (f.layer !== 'clones' || has.clones) && (f.layer !== 'miniature' || has.miniature) ? `<button class="link" data-show="${f.layer}">Voir sur l'image</button>` : ''}
              ${f.code === 'gps' && r.facts.gps ? `<a class="link" target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${r.facts.gps.lat}&mlon=${r.facts.gps.lon}#map=18/${r.facts.gps.lat}/${r.facts.gps.lon}">Ouvrir la carte</a>` : ''}
            </li>`).join('') : '<li class="finding info"><h2>Aucun indice particulier</h2><p>Le fichier ne contient ni trace de logiciel, ni zone recopiée, ni incohérence de date.</p></li>'}
        </ol>
        <dl class="facts">
          <div><dt>Appareil</dt><dd>${esc(r.facts.appareil ?? 'inconnu')}</dd></div>
          <div><dt>Prise de vue</dt><dd>${fmt(r.facts.prise)}</dd></div>
          <div><dt>Dernière modification</dt><dd>${fmt(r.facts.modifiee)}</dd></div>
          <div><dt>Logiciel</dt><dd>${esc(r.facts.logiciel ?? '—')}</dd></div>
          <div><dt>Dimensions</dt><dd>${r.facts.dimensions} px</dd></div>
          <div><dt>Compression</dt><dd>${esc(r.facts.format)}${r.facts.qualite ? `, qualité ≈ ${r.facts.qualite}` : ''}</dd></div>
        </dl>
        <div class="actions">
          <button class="btn" id="again">Examiner une autre photo</button>
          <button class="btn ghost" id="back">Retour à l'accueil</button>
        </div>
        <p class="disclaimer">Contrefil relève des indices, pas des certitudes. Une photo sans indice peut tout de même être trompeuse (grand angle, cadrage flatteur) : rien ne remplace une visite.</p>
      </aside>
    </div>
  </section>`;

  const stage = $('#stage');
  const rot = { 3: 180, 6: 90, 8: -90 }[a.orientation] ?? 0;
  const base = a.canvas;
  base.className = 'stage-img';
  const wrap = document.createElement('div');
  wrap.className = 'stage-inner';
  wrap.style.aspectRatio = `${base.width} / ${base.height}`;
  if (rot) wrap.style.transform = `rotate(${rot}deg)`;
  wrap.append(base);
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  wrap.append(overlay);
  stage.append(wrap);

  const pct = (v: number, t: number) => `${(v / t) * 100}%`;
  const box = (b: { x: number; y: number; w: number; h: number }, cls: string, label: string) =>
    `<div class="box ${cls}" style="left:${pct(b.x, base.width)};top:${pct(b.y, base.height)};width:${pct(b.w, base.width)};height:${pct(b.h, base.height)}"><span>${label}</span></div>`;

  let ela: HTMLCanvasElement | null = null;
  const help: Record<Layer, string> = {
    photo: 'La photo telle qu\'elle a été publiée.',
    clones: 'En pointillé, la zone d\'origine ; en plein, l\'endroit où elle a été recopiée pour masquer quelque chose.',
    miniature: 'À gauche, la vignette d\'origine rangée par l\'appareil dans le fichier. L\'encadré montre ce qui a changé depuis.',
    compression: 'Chaque zone réagit à une nouvelle compression selon son histoire. Une zone collée ou retouchée ressort souvent avec un aspect différent du reste (plus sombre, plus lisse ou plus vif). À lire avec prudence : les bords nets et les textures ressortent toujours.',
  };
  const show = async (layer: Layer) => {
    document.querySelectorAll<HTMLElement>('[data-layer]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.layer === layer)));
    $('#layer-help').textContent = help[layer];
    overlay.innerHTML = '';
    stage.querySelector('.thumb-compare')?.remove();
    base.style.visibility = 'visible';
    stage.querySelector('.ela')?.remove();
    if (layer === 'clones') {
      overlay.innerHTML = r.clones.map((c, i) => box(c.source, 'src', `origine ${i + 1}`) + box(c.copy, 'dst', `copie ${i + 1}`)).join('');
    } else if (layer === 'miniature' && a.thumbUrl) {
      if (r.thumbDiff) overlay.innerHTML = box(r.thumbDiff, 'diff', 'différent de l\'original');
      const t = document.createElement('figure');
      t.className = 'thumb-compare';
      t.innerHTML = `<img src="${a.thumbUrl}" alt="Miniature d'origine"><figcaption>Vignette d'origine</figcaption>`;
      stage.prepend(t);
    } else if (layer === 'compression') {
      if (!ela) { $('#layer-help').textContent = 'Calcul de la carte…'; ela = await compressionMap(base); $('#layer-help').textContent = help.compression; }
      ela.className = 'ela';
      wrap.insertBefore(ela, overlay);
    }
  };
  document.querySelectorAll<HTMLElement>('[data-layer]').forEach((b) => b.addEventListener('click', () => show(b.dataset.layer as Layer)));
  document.querySelectorAll<HTMLElement>('[data-show]').forEach((b) => b.addEventListener('click', () => {
    show(b.dataset.show as Layer);
    stage.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }));
  $('#again').addEventListener('click', () => $('#pick').click());
  $('#back').addEventListener('click', renderWelcome);
  show(has.clones ? 'clones' : r.thumbDiff ? 'miniature' : 'photo');
  window.scrollTo({ top: 0 });
}

// ------------------------------------------------------------------ Événements
app.addEventListener('click', (e) => {
  const d = (e.target as HTMLElement).closest<HTMLElement>('[data-demo]')?.dataset.demo;
  if (d) runDemo(d);
});
$<HTMLInputElement>('#pick').addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement, f = t.files?.[0];
  t.value = '';
  if (f) run(f);
});
$('#home').addEventListener('click', (e) => { e.preventDefault(); renderWelcome(); });
let depth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; $('#drop-overlay').hidden = false; } });
addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('#drop-overlay').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault(); depth = 0; $('#drop-overlay').hidden = true;
  const f = e.dataTransfer?.files?.[0];
  if (f) run(f);
});

const demo = new URLSearchParams(location.search).get('demo');
if (demo && DEMOS.some((d) => d.file.startsWith(demo))) runDemo(DEMOS.find((d) => d.file.startsWith(demo))!.file);
else renderWelcome();
