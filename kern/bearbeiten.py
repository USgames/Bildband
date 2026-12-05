"""Änderungen an einzelnen Album-Dateien, nur auf ausdrücklichen Klick:
- Drehen: nur die EXIF-Ausrichtung eines JPEG wird geändert (zwei Bytes), die Bilddaten bleiben unangetastet,
  es geht also keine Qualität verloren. Gearbeitet wird an einer Kopie, die erst nach Prüfung das Original ersetzt.
- Ins Archiv: Serienbilder aus dem Album nach _Archiv\\Duplikate\\Serien verschieben (nichts wird gelöscht)."""
import os, shutil, struct, subprocess
from . import db, index, vorschau, tags
from .papierkorb import _im_album, _freier_name, leere_ordner_entfernen

JPEG = {'.jpg', '.jpeg'}
# EXIF-Ausrichtung nach 90° im Uhrzeigersinn (gespiegelte Werte entsprechend)
RECHTS = {1: 6, 6: 3, 3: 8, 8: 1, 2: 7, 7: 4, 4: 5, 5: 2}
LINKS = {v: k for k, v in RECHTS.items()}

class BearbeitenFehler(Exception):
    pass

def _ausrichtung_stelle(daten):
    """Byte-Position und Byte-Reihenfolge des Orientation-Werts (Tag 0x0112) in IFD0 eines JPEG, oder None."""
    if daten[:2] != b'\xff\xd8': raise BearbeitenFehler('Keine gültige JPEG-Datei.')
    i = 2
    while i + 4 <= len(daten):
        if daten[i] != 0xFF: return None
        marke = daten[i + 1]
        if marke in (0xD9, 0xDA): return None          # Bildende oder Bilddaten: keine EXIF-Daten davor
        laenge = struct.unpack('>H', daten[i + 2:i + 4])[0]
        if marke == 0xE1 and daten[i + 4:i + 10] == b'Exif\x00\x00':
            t = i + 10
            bo = '<' if daten[t:t + 2] == b'II' else '>' if daten[t:t + 2] == b'MM' else None
            if not bo: return None
            ifd = t + struct.unpack(bo + 'I', daten[t + 4:t + 8])[0]
            n = struct.unpack(bo + 'H', daten[ifd:ifd + 2])[0]
            for k in range(n):
                e = ifd + 2 + 12 * k
                tag, typ, anzahl = struct.unpack(bo + 'HHI', daten[e:e + 8])
                if tag == 0x0112 and typ == 3 and anzahl == 1: return e + 8, bo
            return None
        i += 2 + laenge
    return None

def drehen(con, album, did, richtung):
    """Bild um 90° drehen (richtung 'rechts' oder 'links'). Liefert die neue Ausrichtung."""
    r = con.execute('SELECT * FROM dateien WHERE id=?', (did,)).fetchone()
    if not r: raise BearbeitenFehler('Datei nicht gefunden.')
    if r['typ'] != 'bild' or os.path.splitext(r['name'])[1].lower() not in JPEG:
        raise BearbeitenFehler('Drehen geht nur bei JPEG-Bildern (.jpg). HEIC-, PNG- und andere Bilder bleiben unverändert.')
    pfad = _im_album(album, r['rel'])
    if not os.path.isfile(pfad): raise BearbeitenFehler('Die Datei ist nicht mehr vorhanden.')
    st = os.stat(pfad)
    teil = pfad + '.teil'
    try:
        shutil.copy2(pfad, teil)
        with open(teil, 'rb') as f: daten = f.read()
        stelle = _ausrichtung_stelle(daten)
        if stelle:   # vorhandenen Wert direkt ändern: Dateigröße bleibt gleich
            pos, bo = stelle
            alt = struct.unpack(bo + 'H', daten[pos:pos + 2])[0]
            neu = (RECHTS if richtung == 'rechts' else LINKS).get(alt, 6 if richtung == 'rechts' else 8)
            with open(teil, 'r+b') as f: f.seek(pos); f.write(struct.pack(bo + 'H', neu))
        else:        # keine Ausrichtung gespeichert: mit ExifTool ergänzen (falls installiert)
            neu = 6 if richtung == 'rechts' else 8
            try:
                p = subprocess.run([index.EXIFTOOL, '-n', f'-Orientation={neu}', '-overwrite_original', '-P', '-charset', 'filename=utf8', teil],
                                   capture_output=True, timeout=60, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
                if p.returncode: raise BearbeitenFehler('ExifTool konnte die Ausrichtung nicht setzen.')
            except FileNotFoundError:
                raise BearbeitenFehler('Dieses Bild hat keine gespeicherte Ausrichtung. Zum Ergänzen braucht Bildband ExifTool (siehe Anleitung).')
            with open(teil, 'rb') as f: stelle = _ausrichtung_stelle(f.read())
            if not stelle: raise BearbeitenFehler('Die Ausrichtung ließ sich nicht prüfen.')
        os.utime(teil, (st.st_atime, st.st_mtime))   # Änderungszeit bleibt (Sortierung, Sicherung)
        h = index.hash_datei(teil)
        os.replace(teil, pfad); teil = None
    finally:
        if teil and os.path.exists(teil):
            try: os.remove(teil)
            except OSError: pass
    st2 = os.stat(pfad)
    with con:
        con.execute('UPDATE dateien SET hash=?, groesse=?, mtime=?, hash_alt=NULL WHERE id=?', (h, st2.st_size, st2.st_mtime, did))
        tags.uebertragen(con, r['hash'], h)   # Tags und Favorit gehen mit (die alten bleiben für evtl. Kopien erhalten)
    vorschau.cache_entfernen(did)
    return neu

ARCHIV_SERIEN = os.path.join('_Archiv', 'Duplikate', 'Serien')

def ins_archiv(con, album, ids):
    """Album-Dateien (z. B. überzählige Serienbilder) nach _Archiv\\Duplikate\\Serien\\Jahr\\Jahr-Monat verschieben.
    Sie verschwinden aus den Ansichten und der Sicherung, bleiben aber erhalten (Dubletten-Liste kennt sie weiter)."""
    erg = {'ok': 0, 'fehler': []}; quellordner = set()
    for did in ids:
        r = con.execute('SELECT * FROM dateien WHERE id=?', (int(did),)).fetchone()
        if not r: continue
        try:
            quelle = _im_album(album, r['rel'])
            if not os.path.isfile(quelle): raise FileNotFoundError('Datei ist nicht mehr vorhanden')
            d = r['datum']
            unter = os.path.join(d[:4], d[:7]) if d else 'ohne Datum'
            zielordner = _im_album(album, os.path.join(ARCHIV_SERIEN, unter))
            os.makedirs(zielordner, exist_ok=True)
            ziel = _freier_name(os.path.join(zielordner, r['name']))
            os.rename(quelle, ziel)   # gleiche Platte: nur umbenennen, nichts wird kopiert oder gelöscht
        except (OSError, ValueError) as e:
            erg['fehler'].append(f"{r['name']}: {e}"); continue
        rel = os.path.relpath(ziel, album); st = os.stat(ziel)
        with con:
            con.execute('INSERT OR REPLACE INTO weitere(rel, name, groesse, mtime, hash) VALUES(?,?,?,?,?)',
                        (rel, os.path.basename(rel), st.st_size, st.st_mtime, r['hash']))
            con.execute('DELETE FROM dateien WHERE id=?', (r['id'],))
            db.merke_hoechste_id(con, r['id']); db.geaendert(con)
        vorschau.cache_entfernen(r['id'])
        erg['ok'] += 1; quellordner.add(r['ordner'])
    erg['entfernt'] = leere_ordner_entfernen(con, album, quellordner)
    return erg
