"""Vorschaubilder und Anzeige-Versionen erzeugen (Cache in daten/). Originale werden nur gelesen."""
import os, threading
import numpy as np, cv2
from . import db

GROESSEN = {'vorschau': 400, 'anzeige': 2048, 'papierkorb': 400, 'import': 400, 'importanzeige': 2048}
DAUMENKINO_BILDER = 8          # so viele Standbilder zeigt die Video-Vorschau
DAUMENKINO_HOEHE = 180
DIREKT = {'.jpg', '.jpeg', '.png', '.gif', '.webp'}     # kann der Browser selbst anzeigen
_sperren = {}; _haupt = threading.Lock()
cv2.setNumThreads(2)
try:                                   # HEIC/HEIF (iPhone-Fotos) über Pillow lesbar machen
    import pillow_heif; pillow_heif.register_heif_opener()
except Exception:
    pass

def _cache_pfad(art, did):
    return os.path.join(db.DATEN, art, f'{did % 256:02x}', f'{did}.jpg')

def _lade_bild(pfad, max_kante):
    groesse = os.path.getsize(pfad)
    try:
        daten = np.fromfile(pfad, np.uint8)
        flag = cv2.IMREAD_COLOR
        if max_kante <= 400:
            flag = cv2.IMREAD_REDUCED_COLOR_8 if groesse > 4_000_000 else cv2.IMREAD_REDUCED_COLOR_4 if groesse > 800_000 else cv2.IMREAD_REDUCED_COLOR_2 if groesse > 200_000 else cv2.IMREAD_COLOR
        img = cv2.imdecode(daten, flag)
        if img is not None and min(img.shape[:2]) < 60 and flag != cv2.IMREAD_COLOR:
            img = cv2.imdecode(daten, cv2.IMREAD_COLOR)
        if img is not None: return img
    except Exception:
        pass
    try:                                                   # Ausweichweg: Pillow (z. B. GIF)
        from PIL import Image, ImageOps
        with Image.open(pfad) as im:
            im = ImageOps.exif_transpose(im).convert('RGB')
            return cv2.cvtColor(np.asarray(im), cv2.COLOR_RGB2BGR)
    except Exception:
        return None

def _lade_video(pfad):
    cap = cv2.VideoCapture(pfad)
    try:
        if not cap.isOpened(): return None
        n = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        if n and n > 30: cap.set(cv2.CAP_PROP_POS_FRAMES, min(n // 10, 150))
        ok, img = cap.read()
        return img if ok else None
    finally:
        cap.release()

def erzeugen(art, did, pfad, typ):
    """Liefert den Pfad zur Cache-Datei oder None, wenn das Bild nicht lesbar ist."""
    ziel = _cache_pfad(art, did)
    if os.path.exists(ziel): return ziel
    with _haupt: sp = _sperren.setdefault(ziel, threading.Lock())
    with sp:
        if os.path.exists(ziel): return ziel
        img = _lade_video(pfad) if typ == 'video' else _lade_bild(pfad, GROESSEN[art])
        if img is None: return None
        h, w = img.shape[:2]; m = GROESSEN[art]
        if max(h, w) > m:
            f = m / max(h, w); img = cv2.resize(img, (max(1, int(w * f)), max(1, int(h * f))), interpolation=cv2.INTER_AREA)
        os.makedirs(os.path.dirname(ziel), exist_ok=True)
        ok, buf = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 82 if art == 'vorschau' else 88])
        if not ok: return None
        tmp = ziel + '.tmp'; buf.tofile(tmp); os.replace(tmp, ziel)
        return ziel

def cache_entfernen(did, arten=('vorschau', 'anzeige', 'daumenkino')):
    """Zwischengespeicherte Bilder einer ID löschen (nur in daten/, nie im Album) – IDs können neu vergeben werden."""
    for art in arten:
        try: os.remove(_cache_pfad(art, did))
        except OSError: pass
    if 'vorschau' in arten:            # auch die fürs Abspielen umgewandelte Fassung eines Videos
        from . import umwandeln
        umwandeln.entfernen(did)

def video_dauer(pfad):
    """Länge eines Videos in Sekunden oder None."""
    cap = cv2.VideoCapture(pfad)
    try:
        if not cap.isOpened(): return None
        n, fps = cap.get(cv2.CAP_PROP_FRAME_COUNT), cap.get(cv2.CAP_PROP_FPS)
        return round(n / fps, 1) if n > 0 and 0 < fps < 1000 else None
    finally:
        cap.release()

def daumenkino(did, pfad):
    """Streifen aus mehreren Standbildern eines Videos (nebeneinander in einer JPEG-Datei) für die Video-Vorschau."""
    ziel = _cache_pfad('daumenkino', did)
    if os.path.exists(ziel): return ziel
    with _haupt: sp = _sperren.setdefault(ziel, threading.Lock())
    with sp:
        if os.path.exists(ziel): return ziel
        cap = cv2.VideoCapture(pfad)
        try:
            if not cap.isOpened(): return None
            n = cap.get(cv2.CAP_PROP_FRAME_COUNT)
            bilder = []
            for i in range(DAUMENKINO_BILDER):
                if n and n > DAUMENKINO_BILDER: cap.set(cv2.CAP_PROP_POS_FRAMES, int(n * (i + 0.5) / DAUMENKINO_BILDER))
                ok, img = cap.read()
                if ok and img is not None: bilder.append(img)
        finally:
            cap.release()
        if not bilder: return None
        while len(bilder) < DAUMENKINO_BILDER: bilder.append(bilder[-1])
        h, w = bilder[0].shape[:2]; f = DAUMENKINO_HOEHE / h
        groesse = (max(1, int(w * f)), DAUMENKINO_HOEHE)
        streifen = np.hstack([cv2.resize(b, groesse, interpolation=cv2.INTER_AREA) for b in bilder])
        os.makedirs(os.path.dirname(ziel), exist_ok=True)
        ok, buf = cv2.imencode('.jpg', streifen, [cv2.IMWRITE_JPEG_QUALITY, 78])
        if not ok: return None
        tmp = ziel + '.tmp'; buf.tofile(tmp); os.replace(tmp, ziel)
        return ziel

def braucht_anzeige(name, groesse):
    """Große oder vom Browser nicht darstellbare Bilder bekommen eine verkleinerte JPEG-Fassung."""
    ext = os.path.splitext(name)[1].lower()
    return ext not in DIREKT or groesse > 3_000_000
