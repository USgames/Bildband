"""GPS-Positionen der Aufnahmen für die Karte. Liest nur (per ExifTool, sonst Pillow für JPEG) und merkt sich das
Ergebnis in der Tabelle 'orte' – auch „keine Position“, damit jede Datei nur einmal gelesen wird.
Die Positionen verlassen den PC nie; nur die Kartenbilder lädt der Browser von OpenStreetMap."""
import os, json, subprocess, tempfile, threading
from . import db, index

zustand = {'laeuft': False, 'fertig': 0, 'gesamt': 0}
_sperre = threading.Lock()

def _zahl(v):
    try: return float(v)
    except (TypeError, ValueError): return None

def _aus_exiftool(e):
    lat, lon = _zahl(e.get('GPSLatitude')), _zahl(e.get('GPSLongitude'))
    if (lat is None or lon is None) and e.get('GPSCoordinates'):   # Videos (QuickTime): „Breite Länge Höhe“
        t = str(e['GPSCoordinates']).replace(',', ' ').split()
        if len(t) >= 2: lat, lon = _zahl(t[0]), _zahl(t[1])
    if lat is None or lon is None: return None
    if str(e.get('GPSLatitudeRef', '')).upper().startswith('S') and lat > 0: lat = -lat
    if str(e.get('GPSLongitudeRef', '')).upper().startswith('W') and lon > 0: lon = -lon
    if abs(lat) < 1e-6 and abs(lon) < 1e-6: return None            # 0/0 = Kamera hatte keinen Empfang
    if not (-90 <= lat <= 90 and -180 <= lon <= 180): return None
    return lat, lon

def _aus_pillow(pfad):
    try:
        from PIL import Image
        with Image.open(pfad) as im:
            g = im.getexif().get_ifd(0x8825)
        if not g or 2 not in g or 4 not in g: return None
        grad = lambda w: float(w[0]) + float(w[1]) / 60 + float(w[2]) / 3600
        lat, lon = grad(g[2]), grad(g[4])
        if str(g.get(1, 'N')).upper().startswith('S'): lat = -lat
        if str(g.get(3, 'E')).upper().startswith('W'): lon = -lon
        return None if abs(lat) < 1e-6 and abs(lon) < 1e-6 else (lat, lon)
    except Exception:
        return None

def einlesen(album):
    """Fehlende Positionen lesen (im Hintergrund). Gibt False zurück, wenn schon ein Lauf aktiv ist."""
    if not _sperre.acquire(blocking=False): return False
    zustand.update(laeuft=True, fertig=0, gesamt=0)
    def lauf():
        con = db.verbinden()
        try:
            offen = con.execute('SELECT d.id, d.rel FROM dateien d LEFT JOIN orte o ON o.id = d.id WHERE o.id IS NULL').fetchall()
            zustand['gesamt'] = len(offen)
            mit_exiftool = os.path.isfile(index.EXIFTOOL)
            for i in range(0, len(offen), 400):
                teil = offen[i:i + 400]
                pfade = {os.path.normcase(os.path.normpath(os.path.join(album, r['rel']))): r['id'] for r in teil}
                pos = {}
                if mit_exiftool:
                    with tempfile.NamedTemporaryFile('w', encoding='utf-8', suffix='.txt', delete=False) as f:
                        f.write('\n'.join(os.path.join(album, r['rel']) for r in teil)); arg = f.name
                    try:
                        p = subprocess.run([index.EXIFTOOL, '-j', '-n', '-fast', '-charset', 'filename=utf8', '-GPSLatitude', '-GPSLongitude',
                                            '-GPSLatitudeRef', '-GPSLongitudeRef', '-GPSCoordinates', '-@', arg],
                                           capture_output=True, timeout=1800, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
                        for e in json.loads(p.stdout.decode('utf-8') or '[]'):
                            did = pfade.get(os.path.normcase(os.path.normpath(e.get('SourceFile', ''))))
                            if did: pos[did] = _aus_exiftool(e)
                    except (OSError, ValueError, subprocess.TimeoutExpired):
                        pass
                    finally:
                        os.remove(arg)
                else:
                    for r in teil:
                        if os.path.splitext(r['rel'])[1].lower() in ('.jpg', '.jpeg'): pos[r['id']] = _aus_pillow(os.path.join(album, r['rel']))
                with con:
                    con.executemany('INSERT OR REPLACE INTO orte(id, lat, lon) VALUES(?,?,?)',
                                    [(r['id'], *(pos.get(r['id']) or (None, None))) for r in teil])
                zustand['fertig'] = min(len(offen), i + 400)
            con.execute('DELETE FROM orte WHERE id NOT IN (SELECT id FROM dateien)'); con.commit()
        finally:
            con.close(); zustand['laeuft'] = False; _sperre.release()
    threading.Thread(target=lauf, daemon=True).start()
    return True

def position(con, album, did):
    """Position einer einzelnen Datei für den Infobereich: (lat, lon) oder None. Noch nicht gelesen: jetzt lesen und merken."""
    r = con.execute('SELECT lat, lon FROM orte WHERE id=?', (did,)).fetchone()
    if r: return (r['lat'], r['lon']) if r['lat'] is not None else None
    d = con.execute('SELECT rel FROM dateien WHERE id=?', (did,)).fetchone()
    if not d: return None
    pfad = os.path.join(album, d['rel'])
    if not os.path.isfile(pfad): return None
    pos = None
    if os.path.isfile(index.EXIFTOOL):
        # Pfad über eine Argumentdatei übergeben (UTF-8), damit auch Umlaute im Namen sicher ankommen
        with tempfile.NamedTemporaryFile('w', encoding='utf-8', suffix='.txt', delete=False) as f:
            f.write(pfad); arg = f.name
        try:
            p = subprocess.run([index.EXIFTOOL, '-j', '-n', '-fast', '-charset', 'filename=utf8', '-GPSLatitude', '-GPSLongitude',
                                '-GPSLatitudeRef', '-GPSLongitudeRef', '-GPSCoordinates', '-@', arg],
                               capture_output=True, timeout=30, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            e = (json.loads(p.stdout.decode('utf-8') or '[]') or [{}])[0]
            pos = _aus_exiftool(e)
        except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
            return None   # nicht merken: beim nächsten Mal erneut versuchen
        finally:
            os.remove(arg)
    elif os.path.splitext(pfad)[1].lower() in ('.jpg', '.jpeg'):
        pos = _aus_pillow(pfad)
    with con: con.execute('INSERT OR REPLACE INTO orte(id, lat, lon) VALUES(?,?,?)', (did, *(pos or (None, None))))
    return pos

def punkte(con):
    """Alle Aufnahmen mit Position: [[id, lat, lon], …] (auf 5 Nachkommastellen ≈ 1 m gerundet)."""
    return [[r[0], round(r[1], 5), round(r[2], 5)] for r in
            con.execute('SELECT o.id, o.lat, o.lon FROM orte o JOIN dateien d ON d.id = o.id WHERE o.lat IS NOT NULL')]

def offen(con):
    return con.execute('SELECT COUNT(*) FROM dateien d LEFT JOIN orte o ON o.id = d.id WHERE o.id IS NULL').fetchone()[0]
