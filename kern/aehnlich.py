"""Ähnliche Bilder im ganzen Album finden, ausgehend von einem Bild (Vollbild → „Ähnliche Bilder“). Liest nur.

Jedes Bild bekommt einen Bild-Fingerabdruck aus seinem Vorschaubild: Helligkeitsverlauf eines 9×8-Mini-Bildes
waagerecht und senkrecht (2 × 64 Bit). Er hängt am Inhalt (Datei-Hash) und wird in der Tabelle 'bildmerkmal' gemerkt,
damit jedes Bild nur einmal berechnet wird. Die erste Suche in einem großen Album dauert deshalb etwas länger.
"""
import os, threading
import numpy as np, cv2
from . import vorschau, db

SCHWELLE = 22          # höchstens so viele von 128 Bit Unterschied gelten als „ähnlich“
HOECHSTENS = 300       # so viele Treffer werden höchstens gezeigt
zustand = {'laeuft': False, 'id': None, 'fertig': 0, 'gesamt': 0, 'ergebnis': None, 'fehler': None}
_sperre = threading.Lock()

def _tabelle(con):
    con.execute('CREATE TABLE IF NOT EXISTS bildmerkmal (hash TEXT PRIMARY KEY, merkmal TEXT, seite REAL)')

def _merkmal(pfad):
    """(128-Bit-Zahl als Hex-Text, Seitenverhältnis) oder None."""
    img = cv2.imdecode(np.fromfile(pfad, np.uint8), cv2.IMREAD_GRAYSCALE)
    if img is None: return None
    h, w = img.shape[:2]
    a = cv2.resize(img, (9, 8), interpolation=cv2.INTER_AREA).astype(np.int16)
    b = cv2.resize(img, (8, 9), interpolation=cv2.INTER_AREA).astype(np.int16)
    bits = list((a[:, 1:] > a[:, :-1]).flatten()) + list((b[1:, :] > b[:-1, :]).flatten())
    return f"{int(''.join('1' if x else '0' for x in bits), 2):032x}", (w / h if h else 1.0)

def starten(album, did):
    """Sucht Bilder, die Datei `did` ähneln. Läuft schon eine Suche, gilt ihr Ergebnis künftig für `did`."""
    with _sperre:
        if zustand['laeuft']:
            if zustand['id'] != did: zustand.update(id=did, ergebnis=None)
            return
        zustand.update(laeuft=True, id=did, fertig=0, gesamt=0, ergebnis=None, fehler=None)
    threading.Thread(target=_lauf, args=(album,), daemon=True).start()

def _lauf(album):
    con = db.verbinden()
    try:
        _tabelle(con)
        zeilen = con.execute("SELECT id, rel, hash FROM dateien WHERE typ='bild' AND hash IS NOT NULL").fetchall()
        bekannt = {r['hash']: (int(r['merkmal'], 16), r['seite']) for r in con.execute('SELECT hash, merkmal, seite FROM bildmerkmal')
                   if r['merkmal']}
        fehlen = {}
        for r in zeilen:
            if r['hash'] not in bekannt: fehlen.setdefault(r['hash'], r)
        # Erst das gesuchte Bild selbst, damit es nicht am Ende der Liste wartet
        ziel = next((r for r in zeilen if r['id'] == zustand['id']), None)
        reihe = list(fehlen.values())
        if ziel and ziel['hash'] in fehlen: reihe.sort(key=lambda r: r['hash'] != ziel['hash'])
        zustand['gesamt'] = len(reihe)
        neu = []
        for n, r in enumerate(reihe):
            m = None
            try:
                p = os.path.join(album, r['rel'])
                c = vorschau.erzeugen('vorschau', r['id'], p, 'bild') if os.path.isfile(p) else None
                m = _merkmal(c) if c else None
            except (OSError, cv2.error, ValueError):
                m = None
            neu.append((r['hash'], m[0] if m else None, m[1] if m else None))
            if m: bekannt[r['hash']] = (int(m[0], 16), m[1])
            if len(neu) >= 200:
                with con: con.executemany('INSERT OR REPLACE INTO bildmerkmal VALUES(?,?,?)', neu)
                neu = []
            zustand['fertig'] = n + 1
        if neu:
            with con: con.executemany('INSERT OR REPLACE INTO bildmerkmal VALUES(?,?,?)', neu)
        zustand['ergebnis'] = _vergleichen(zeilen, bekannt, zustand['id'])
    except Exception as e:
        zustand['fehler'] = str(e)
    finally:
        zustand['laeuft'] = False
        con.close()

def _vergleichen(zeilen, bekannt, did):
    ziel = next((r for r in zeilen if r['id'] == did), None)
    if not ziel or ziel['hash'] not in bekannt: return []
    m0, s0 = bekannt[ziel['hash']]
    treffer = []
    for r in zeilen:
        if r['hash'] == ziel['hash'] or r['hash'] not in bekannt: continue   # gleicher Inhalt = Dublette, keine „ähnliche“
        m, s = bekannt[r['hash']]
        if abs(s - s0) > 0.15 * max(s, s0): continue                          # Hoch- und Querformat passen nicht zusammen
        a = bin(m ^ m0).count('1')
        if a <= SCHWELLE: treffer.append((a, r['id']))
    treffer.sort()
    return [{'id': i, 'abstand': a} for a, i in treffer[:HOECHSTENS]]

def stand(did):
    """Für die Anzeige: Fortschritt, und sobald fertig, das Ergebnis für `did`."""
    z = dict(zustand)
    if z['id'] != did: z['ergebnis'] = None
    return z
