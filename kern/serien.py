"""Optisch ähnliche Aufnahmen im Import-Eingang finden (Serienbilder), nur als Vorschlag.

Zwei Bilder gelten als Serie, wenn sie kurz nacheinander aufgenommen wurden (höchstens ABSTAND Sekunden)
und ihr Bild-Fingerabdruck (dHash: Helligkeitsverlauf eines 9×8-Mini-Bildes) fast gleich ist.
Je Serie wird das schärfste Bild (Varianz des Laplace-Filters) als „behalten“ vorgeschlagen.
Entschieden wird immer vom Nutzer; diese Datei liest nur.
"""
import datetime, threading
import numpy as np, cv2
from . import vorschau

ABSTAND = 15          # Sekunden zwischen zwei Aufnahmen einer Serie
SCHWELLE = 12         # höchstens so viele von 64 Bits Unterschied im dHash
_cache = {}           # Datei-Hash -> (dhash, schaerfe, seitenverhaeltnis)
_sperre = threading.Lock()

def _merkmale(eid, pfad, sha):
    with _sperre:
        if sha in _cache: return _cache[sha]
    c = vorschau.erzeugen('importanzeige', eid, pfad, 'bild')   # auch HEIC; wird für die Großansicht ohnehin gebraucht
    if not c: return None
    img = cv2.imdecode(np.fromfile(c, np.uint8), cv2.IMREAD_GRAYSCALE)
    if img is None: return None
    h, w = img.shape[:2]
    klein = cv2.resize(img, (9, 8), interpolation=cv2.INTER_AREA).astype(np.int16)
    bits = (klein[:, 1:] > klein[:, :-1]).flatten()
    dhash = int(''.join('1' if b else '0' for b in bits), 2)
    # Schärfe auf verkleinertem, leicht entrauschtem Bild messen: Bildrauschen soll nicht als „scharf“ zählen
    f = 640 / max(h, w)
    mittel = cv2.resize(img, (max(1, int(w * f)), max(1, int(h * f))), interpolation=cv2.INTER_AREA) if f < 1 else img
    schaerfe = float(cv2.Laplacian(cv2.medianBlur(mittel, 3), cv2.CV_64F).var())
    m = (dhash, schaerfe, w / h if h else 1)
    with _sperre: _cache[sha] = m
    return m

def _zeit(d):
    try: return datetime.datetime.strptime(d, '%Y-%m-%d %H:%M:%S')
    except (TypeError, ValueError): return None

def finden(con, eingang_pfad):
    """Serien im Eingang: [{'ids': [...], 'beste': id}], nur Bilder mit Aufnahmezeit, je Serie mind. 2 Bilder."""
    zeilen = []
    for r in con.execute("SELECT id, hash, datum FROM eingang WHERE typ='bild' AND datum IS NOT NULL ORDER BY datum, id"):
        t = _zeit(r['datum'])
        if not t or r['datum'].endswith('00:00:00'): continue   # nur Datum ohne Uhrzeit: zu ungenau
        p, _ = eingang_pfad(con, r['id'])
        if not p: continue
        m = _merkmale(r['id'], p, r['hash'])
        if m: zeilen.append((r['id'], t, m))
    serien, akt = [], []
    for z in zeilen:
        if akt:
            v = akt[-1]
            nah = (z[1] - v[1]).total_seconds() <= ABSTAND
            aehnlich = bin(z[2][0] ^ v[2][0]).count('1') <= SCHWELLE and abs(z[2][2] - v[2][2]) < 0.05
            if nah and aehnlich: akt.append(z); continue
            if len(akt) > 1: serien.append(akt)
        akt = [z]
    if len(akt) > 1: serien.append(akt)
    return [{'ids': [z[0] for z in s], 'beste': max(s, key=lambda z: z[2][1])[0]} for s in serien]
