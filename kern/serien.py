"""Optisch ähnliche Aufnahmen finden (Serienbilder), im Import-Eingang oder in einem Album-Ordner, nur als Vorschlag.

Zwei Bilder gelten als Serie, wenn sie kurz nacheinander aufgenommen wurden (höchstens ABSTAND Sekunden)
und ihr Bild-Fingerabdruck (dHash: Helligkeitsverlauf eines 9×8-Mini-Bildes) fast gleich ist.
Je Serie wird das schärfste Bild (Varianz des Laplace-Filters) als „behalten“ vorgeschlagen.
Entschieden wird immer vom Nutzer; diese Datei liest nur.
"""
import os, datetime, threading
import numpy as np, cv2
from . import vorschau, db

ABSTAND = 15          # Sekunden zwischen zwei Aufnahmen einer Serie
SCHWELLE = 12         # höchstens so viele von 64 Bits Unterschied im dHash
_cache = {}           # Datei-Hash -> (dhash, schaerfe, seitenverhaeltnis)
_sperre = threading.Lock()

def _merkmale(sha, bildpfad):
    """bildpfad: Funktion, die den Pfad eines lesbaren Bildes liefert (erst aufgerufen, wenn nicht im Cache)."""
    with _sperre:
        if sha and sha in _cache: return _cache[sha]
    c = bildpfad()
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
    if sha:
        with _sperre: _cache[sha] = m
    return m

def _zeit(d):
    try: return datetime.datetime.strptime(d, '%Y-%m-%d %H:%M:%S')
    except (TypeError, ValueError): return None

def gruppieren(kandidaten, fortschritt=None):
    """kandidaten: [(id, datum, hash, bildpfad_funktion)]. Nur Bilder mit genauer Aufnahmezeit zählen.
    Merkmale werden nur für Bilder berechnet, die einen zeitlichen Nachbarn haben (spart bei großen Ordnern viel Zeit)."""
    z = sorted(((k[0], _zeit(k[1]), k[2], k[3]) for k in kandidaten
                if k[1] and not k[1].endswith('00:00:00') and _zeit(k[1])), key=lambda x: (x[1], x[0]))
    nah = [i for i in range(len(z)) if (i > 0 and (z[i][1] - z[i - 1][1]).total_seconds() <= ABSTAND)
           or (i + 1 < len(z) and (z[i + 1][1] - z[i][1]).total_seconds() <= ABSTAND)]
    if fortschritt: fortschritt(0, len(nah))
    zeilen = []
    for n, i in enumerate(nah):
        m = _merkmale(z[i][2], z[i][3])
        if m: zeilen.append((z[i][0], z[i][1], m))
        if fortschritt: fortschritt(n + 1, len(nah))
    serien, akt = [], []
    for x in zeilen:
        if akt:
            v = akt[-1]
            zeitlich = (x[1] - v[1]).total_seconds() <= ABSTAND
            aehnlich = bin(x[2][0] ^ v[2][0]).count('1') <= SCHWELLE and abs(x[2][2] - v[2][2]) < 0.05
            if zeitlich and aehnlich: akt.append(x); continue
            if len(akt) > 1: serien.append(akt)
        akt = [x]
    if len(akt) > 1: serien.append(akt)
    return [{'ids': [x[0] for x in s], 'beste': max(s, key=lambda x: x[2][1])[0]} for s in serien]

def finden(con, eingang_pfad):
    """Serien im Import-Eingang: [{'ids': [...], 'beste': id}]."""
    def pfad_fn(eid):
        def f():
            p, _ = eingang_pfad(con, eid)
            return vorschau.erzeugen('importanzeige', eid, p, 'bild') if p else None   # auch HEIC
        return f
    return gruppieren([(r['id'], r['datum'], r['hash'], pfad_fn(r['id']))
                       for r in con.execute("SELECT id, hash, datum FROM eingang WHERE typ='bild' AND datum IS NOT NULL")])

# ---------- Serien in einem Album-Ordner (läuft im Hintergrund, großer Ordner kann dauern) ----------
album_zustand = {'laeuft': False, 'pfad': None, 'fertig': 0, 'gesamt': 0, 'ergebnis': None, 'fehler': None}

def album_starten(album, pfad):
    """Startet die Suche für die Bilder direkt in Ordner `pfad`. False, wenn schon eine läuft."""
    if album_zustand['laeuft']: return False
    album_zustand.update(laeuft=True, pfad=pfad, fertig=0, gesamt=0, ergebnis=None, fehler=None)
    threading.Thread(target=_album_lauf, args=(album, pfad), daemon=True).start()
    return True

def _album_lauf(album, pfad):
    con = db.verbinden()
    try:
        def pfad_fn(r):
            def f():
                p = os.path.normpath(os.path.join(album, r['rel']))
                if not os.path.isfile(p): return None
                return vorschau.erzeugen('anzeige', r['id'], p, 'bild') if vorschau.braucht_anzeige(r['name'], r['groesse'] or 0) else p
            return f
        zeilen = con.execute("SELECT id, rel, name, groesse, hash, datum FROM dateien WHERE ordner=? AND typ='bild' AND datum IS NOT NULL",
                             (pfad,)).fetchall()
        def fortschritt(n, g): album_zustand.update(fertig=n, gesamt=g)
        album_zustand['ergebnis'] = gruppieren([(r['id'], r['datum'], r['hash'], pfad_fn(r)) for r in zeilen], fortschritt)
    except Exception as e:
        album_zustand['fehler'] = str(e)
    finally:
        album_zustand['laeuft'] = False
        con.close()
