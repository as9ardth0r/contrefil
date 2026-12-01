# Contrefil : cette photo d'annonce dit-elle la vérité ?

On dépose une photo d'annonce (location, vente, voiture…) et Contrefil cherche les traces de retouche, puis les explique en français clair :

- **Zones recopiées** : l'outil « tampon » laisse le même morceau d'image, jusqu'au grain, à deux endroits. Détection par blocs (basses fréquences DCT, tri, vote sur le décalage), puis vérification en pleine résolution : une vraie copie reproduit aussi le grain, un motif qui se répète naturellement (fenêtres, briques) non. Le seuil est volontairement strict : mieux vaut rater une retouche qu'accuser à tort.
- **Miniature cachée** : l'appareil range une vignette de la photo d'origine dans l'EXIF. Si elle ne correspond plus à l'image, la zone qui a changé est encadrée.
- **Date, appareil, lieu** : photo prise il y a des années, date dans le futur, recadrage (dimensions EXIF différentes), coordonnées GPS à comparer avec l'adresse.
- **Logiciels et IA** : Photoshop, Snapseed, Canva… ; marquage IPTC « créé par IA », Firefly, DALL·E, Midjourney ; présence d'un certificat C2PA.
- **Compression** : tables de quantification d'appareil photo ou de logiciel (qualité estimée), et une **carte de compression** (ELA) à explorer à l'œil.

**Tout se passe dans le navigateur** : la photo n'est envoyée nulle part.

## Démo

Quatre annonces fictives, dessinées par `scripts/make_demo.py` (aucune vraie photo) :

| Fichier | Ce qu'on doit trouver |
|---|---|
| `01-studio-vue-mer.jpg` | Rien de suspect (photo d'origine, GPS) |
| `02-appartement-terrasse.jpg` | Retouchée : grue effacée (miniature), tache masquée par clonage, Photoshop |
| `03-maison-jardin.jpg` | Photo de 2018 prise avec un iPhone 6 |
| `04-villa-piscine.jpg` | Aucune métadonnée, format réseau social |

`/?demo=02` ouvre directement un exemple.

## Développement

```bash
npm install
npm run dev
npm test                 # 7 tests : structure JPEG + rapports des 4 photos de démo
python3 scripts/make_demo.py   # régénère public/demo (pip install pillow numpy piexif)
```

## Mise en ligne (Cloudflare)

```bash
npm run deploy           # build + wrangler deploy
```

## Limites, honnêtement

- Une capture d'écran ou une photo passée par WhatsApp, Facebook, etc. perd ses métadonnées et sa miniature : il reste le clonage et la carte de compression.
- La détection de clonage repère les copies franches ; une copie redimensionnée ou pivotée lui échappe.
- Aucun indice ne prouve qu'une photo est honnête (grand angle, cadrage flatteur…).

Stack : Vite, TypeScript strict, exifr, Canvas. Aucune dépendance serveur.
