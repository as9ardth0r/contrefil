"""Fabrique les photos d'annonce fictives de la démo Contrefil.

Toutes les scènes sont dessinées par le script (aucune photo réelle) :
  01  studio-vue-mer.jpg       photo d'origine, rien à signaler
  02  appartement-terrasse.jpg retouchée : grue effacée, tache masquée par clonage,
                               repassée dans Photoshop (la miniature EXIF montre l'original)
  03  maison-jardin.jpg        authentique mais prise en 2018 avec un vieux téléphone
  04  villa-piscine.jpg        aucune métadonnée, redimensionnée, piscine collée
                               depuis une autre image (compression différente)

python3 scripts/make_demo.py
"""
import io
import json
import os

import numpy as np
import piexif
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "demo")
W, H = 1600, 1200

# Tables de quantification « maison » façon appareil photo (différentes des tables IJG standard)
CAM_LUMA = [1, 1, 1, 2, 2, 4, 5, 6, 1, 1, 2, 2, 3, 7, 7, 7, 2, 2, 2, 3, 5, 7, 8, 7, 2, 2, 3, 3, 6, 10, 10, 7,
            2, 3, 4, 7, 8, 13, 12, 9, 3, 4, 7, 8, 10, 12, 14, 11, 6, 8, 9, 10, 12, 15, 14, 12, 9, 11, 11, 12, 13, 12, 12, 12]
CAM_CHROMA = [1, 2, 3, 5, 11, 12, 12, 12, 2, 3, 3, 8, 12, 12, 12, 12, 3, 3, 7, 12, 12, 12, 12, 12, 6, 8, 12, 12, 12, 12, 12, 12] + [12] * 32


def rng(seed):
    return np.random.default_rng(seed)


def smooth_noise(r, h, w, scale):
    small = r.random((max(2, h // scale), max(2, w // scale)))
    return np.asarray(Image.fromarray((small * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC), dtype=float) / 255


def sky(r, h, w, top=(70, 130, 200), bottom=(185, 215, 240)):
    y = np.linspace(0, 1, h)[:, None, None]
    img = np.array(top)[None, None, :] * (1 - y) + np.array(bottom)[None, None, :] * y
    img = np.repeat(img, w, axis=1)
    c = smooth_noise(r, h, w, 90) * 0.6 + smooth_noise(r, h, w, 30) * 0.4
    clouds = np.clip((c - 0.55) * 4, 0, 1)[..., None]
    return img * (1 - clouds * 0.85) + 245 * clouds * 0.85


def bricks(r, h, w, base=(176, 96, 70)):
    img = np.zeros((h, w, 3)) + base
    img += (r.random((h, w, 1)) - 0.5) * 30
    bh, bw = 22, 54
    for row, y in enumerate(range(0, h, bh)):
        off = (bw // 2) * (row % 2)
        lum = r.normal(0, 13, (w // bw + 3, 1))
        tint = lum + r.normal(0, 3, (w // bw + 3, 3))
        for k, x in enumerate(range(-off, w, bw)):
            img[y:y + bh, max(0, x):x + bw] += tint[k]
        img[y:y + 3, :] = (205, 200, 190)
        for x in range(-off, w, bw):
            if 0 <= x < w:
                img[y:y + bh, x:x + 3] = (205, 200, 190)
    return img


def finish(arr, seed, blur=0.6, grain=3.0):
    """Toile de base, sans grain (le grain est ajouté à la fin par grain())."""
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def grain(im, seed, blur=0.6, sigma=3.0):
    r = rng(seed + 99)
    arr = np.asarray(im, dtype=float) + r.normal(0, sigma, (im.height, im.width, 3))
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(blur))


def scene_mer(seed=1):
    r = rng(seed)
    a = np.zeros((H, W, 3))
    hz = 520
    a[:hz] = sky(r, hz, W)
    sea = np.zeros((300, W, 3)) + (40, 90, 130)
    waves = smooth_noise(r, 300, W, 6)[..., None]
    streak = np.sin(np.linspace(0, 260, 300))[:, None, None] * 6
    a[hz:hz + 300] = sea + (waves - 0.5) * 40 + streak
    sand = np.zeros((H - hz - 300, W, 3)) + (214, 190, 150)
    a[hz + 300:] = sand + (smooth_noise(r, H - hz - 300, W, 4)[..., None] - 0.5) * 40
    a[300:900, 1150:1600] = bricks(r, 600, 450, (200, 196, 186))
    im = finish(a, seed)
    d = ImageDraw.Draw(im)
    for y in range(340, 860, 110):
        for x in range(1190, 1580, 95):
            d.rectangle([x, y, x + 60, y + 75], fill=(60, 80, 100), outline=(240, 240, 235), width=5)
    d.rectangle([0, 812, 1150, 840], fill=(150, 150, 145))
    return grain(im, seed)


def scene_terrasse(seed=2, crane=True, stain=True):
    r = rng(seed)
    a = np.zeros((H, W, 3))
    a[:380] = sky(r, 380, W, (90, 150, 210), (200, 225, 245))
    a[380:] = bricks(r, H - 380, W)
    im = finish(a, seed)
    d = ImageDraw.Draw(im)
    if crane:  # grue de chantier dans le ciel
        d.rectangle([300, 40, 318, 380], fill=(230, 170, 40))
        d.rectangle([150, 40, 760, 58], fill=(230, 170, 40))
        for x in range(160, 760, 30):
            d.line([x, 40, x + 15, 58], fill=(120, 90, 20), width=3)
        d.line([650, 58, 650, 200], fill=(60, 60, 60), width=3)
    for x in (120, 620, 1120):  # fenêtres
        d.rectangle([x, 470, x + 300, 760], fill=(70, 95, 120), outline=(235, 235, 230), width=10)
        d.line([x + 150, 470, x + 150, 760], fill=(235, 235, 230), width=8)
    d.rectangle([0, 900, W, 920], fill=(90, 90, 90))  # garde-corps de terrasse
    for x in range(10, W, 46):
        d.rectangle([x, 920, x + 8, 1120], fill=(90, 90, 90))
    for x in (200, 760, 1300):  # pots de fleurs
        d.ellipse([x - 60, 820, x + 60, 900], fill=(60, 120, 50))
        d.rectangle([x - 40, 880, x + 40, 960], fill=(150, 80, 50))
    if stain:  # tache d'humidité sur le mur
        sx, sy = 980, 800
        stain_arr = np.asarray(im, dtype=float)
        yy, xx = np.mgrid[0:H, 0:W]
        mask = np.exp(-(((xx - sx) / 70) ** 2 + ((yy - sy) / 45) ** 2))
        stain_arr = stain_arr * (1 - 0.55 * mask[..., None]) + np.array([60, 60, 40]) * 0.55 * mask[..., None]
        im = Image.fromarray(np.clip(stain_arr, 0, 255).astype(np.uint8))
    return grain(im, seed)


def scene_jardin(seed=3):
    r = rng(seed)
    a = np.zeros((H, W, 3))
    a[:600] = sky(r, 600, W, (100, 150, 205), (210, 228, 240))
    grass = np.zeros((600, W, 3)) + (70, 130, 50)
    a[600:] = grass + (r.random((600, W, 1)) - 0.5) * 50 + (smooth_noise(r, 600, W, 20)[..., None] - 0.5) * 40
    a[330:720, 450:1150] = bricks(r, 390, 700, (225, 215, 195))
    im = finish(a, seed)
    d = ImageDraw.Draw(im)
    d.polygon([(410, 335), (800, 120), (1190, 335)], fill=(120, 60, 50))
    for x in (520, 900):
        d.rectangle([x, 420, x + 140, 540], fill=(70, 90, 110), outline=(250, 250, 250), width=8)
    d.rectangle([740, 560, 840, 720], fill=(90, 60, 40))
    for cx, cy, rr in ((180, 520, 140), (260, 430, 110), (1380, 540, 160)):
        d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(40, 95, 40))
    return grain(im, seed)


def scene_villa(seed=4):
    r = rng(seed)
    a = np.zeros((H, W, 3))
    a[:450] = sky(r, 450, W, (40, 120, 210), (170, 210, 245))
    a[450:] = (235, 228, 215)
    a[450:] += (r.random((H - 450, W, 1)) - 0.5) * 25
    im = finish(a, seed)
    d = ImageDraw.Draw(im)
    d.rectangle([200, 250, 1400, 640], fill=(248, 246, 240))
    for x in range(260, 1380, 180):
        d.rectangle([x, 330, x + 110, 520], fill=(60, 90, 120))
    for y in range(660, H, 70):
        d.line([0, y, W, y], fill=(205, 196, 180), width=3)
    return grain(im, seed)


def piscine(seed=5):
    r = rng(seed)
    w, h = 900, 380
    a = np.zeros((h, w, 3)) + (40, 170, 210)
    ripples = smooth_noise(r, h, w, 8)
    a += (ripples[..., None] - 0.5) * 70
    a[:14], a[-14:], a[:, :14], a[:, -14:] = 250, 250, 250, 250
    return grain(finish(a, seed), seed, blur=0.4)


# --------------------------------------------------------------------------

def jpeg_bytes(im, **kw):
    b = io.BytesIO()
    im.save(b, "JPEG", **kw)
    return b.getvalue()


def thumb_bytes(im):
    t = im.copy()
    t.thumbnail((160, 120))
    return jpeg_bytes(t, quality=80)


def exif_dict(make, model, date, software=None, modify=None, gps=None, w=W, h=H, thumb=None):
    z = {
        "0th": {piexif.ImageIFD.Make: make.encode(), piexif.ImageIFD.Model: model.encode(),
                piexif.ImageIFD.DateTime: (modify or date).encode(), piexif.ImageIFD.Orientation: 1},
        "Exif": {piexif.ExifIFD.DateTimeOriginal: date.encode(), piexif.ExifIFD.DateTimeDigitized: date.encode(),
                 piexif.ExifIFD.PixelXDimension: w, piexif.ExifIFD.PixelYDimension: h,
                 piexif.ExifIFD.ExposureTime: (1, 500), piexif.ExifIFD.FNumber: (18, 10),
                 piexif.ExifIFD.ISOSpeedRatings: 50},
        "GPS": {}, "1st": {}, "thumbnail": None,
    }
    if software:
        z["0th"][piexif.ImageIFD.Software] = software.encode()
    if gps:
        lat, lon = gps
        def dms(v):
            v = abs(v); d = int(v); m = int((v - d) * 60); s = round(((v - d) * 60 - m) * 60 * 100)
            return ((d, 1), (m, 1), (s, 100))
        z["GPS"] = {piexif.GPSIFD.GPSLatitudeRef: b"N" if lat >= 0 else b"S", piexif.GPSIFD.GPSLatitude: dms(lat),
                    piexif.GPSIFD.GPSLongitudeRef: b"E" if lon >= 0 else b"W", piexif.GPSIFD.GPSLongitude: dms(lon)}
    if thumb:
        z["thumbnail"] = thumb
        z["1st"] = {piexif.ImageIFD.Compression: 6, piexif.ImageIFD.XResolution: (72, 1), piexif.ImageIFD.YResolution: (72, 1)}
    return piexif.dump(z)


def main():
    os.makedirs(OUT, exist_ok=True)
    files = []

    # 01 — authentique
    im = scene_mer()
    ex = exif_dict("samsung", "Galaxy S23", "2026:10:18 15:42:07", gps=(50.7714, 1.6107), thumb=thumb_bytes(im))
    open(f"{OUT}/01-studio-vue-mer.jpg", "wb").write(
        jpeg_bytes(im, qtables=[CAM_LUMA, CAM_CHROMA], subsampling=2, exif=ex))
    files.append("01-studio-vue-mer.jpg")

    # 02 — retouchée : la miniature garde l'original (grue + tache)
    orig = scene_terrasse(crane=True, stain=True)
    cam = Image.open(io.BytesIO(jpeg_bytes(orig, qtables=[CAM_LUMA, CAM_CHROMA], subsampling=2)))
    ed = cam.copy()
    ed.paste(cam.crop((880, 0, 1560, 380)), (100, 0))            # ciel recopié sur la grue
    ed.paste(cam.crop((420, 770, 600, 880)), (890, 760))         # briques clonées sur la tache
    ex = exif_dict("Apple", "iPhone 15", "2026:09:02 11:05:33", software="Adobe Photoshop 25.1 (Windows)",
                   modify="2026:11:20 22:14:51", thumb=thumb_bytes(orig))
    open(f"{OUT}/02-appartement-terrasse.jpg", "wb").write(jpeg_bytes(ed, quality=88, exif=ex))
    files.append("02-appartement-terrasse.jpg")
    # Pour l'accueil : la scène d'origine, révélée sous la loupe
    orig.resize((1200, 900), Image.LANCZOS).save(f"{OUT}/accueil-original.jpg", quality=82)
    ed.resize((1200, 900), Image.LANCZOS).save(f"{OUT}/accueil-retouche.jpg", quality=82)

    # 03 — ancienne photo réutilisée
    im = scene_jardin()
    ex = exif_dict("Apple", "iPhone 6", "2018:06:14 18:21:40", gps=(50.7650, 1.6200), thumb=thumb_bytes(im))
    open(f"{OUT}/03-maison-jardin.jpg", "wb").write(
        jpeg_bytes(im, qtables=[CAM_LUMA, CAM_CHROMA], subsampling=2, exif=ex))
    files.append("03-maison-jardin.jpg")

    # 04 — piscine collée depuis une autre image très compressée, puis tout réduit et sans métadonnées
    villa = scene_villa().resize((1080, 810), Image.LANCZOS)
    pool = Image.open(io.BytesIO(jpeg_bytes(piscine().resize((608, 256), Image.LANCZOS), quality=55)))
    villa.paste(pool, (240, 488))   # collée telle quelle, sans retouche du grain
    open(f"{OUT}/04-villa-piscine.jpg", "wb").write(jpeg_bytes(villa, quality=90))
    files.append("04-villa-piscine.jpg")

    json.dump(files, open(f"{OUT}/index.json", "w"))
    print("Démo générée :", ", ".join(files))


if __name__ == "__main__":
    main()
