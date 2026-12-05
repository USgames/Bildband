"""Index über das Album: liest nur, schreibt nur in die eigene Datenbank."""
import os, re, json, time, hashlib, subprocess, tempfile, threading
from . import db, vorschau

BILD = {'.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.heic', '.heif', '.tif', '.tiff'}
VIDEO = {'.mp4', '.mov', '.m4v', '.avi', '.mpg', '.mpeg', '.wmv', '.3gp', '.mkv', '.webm', '.mts'}
def _exiftool_finden():
    """ExifTool suchen: Umgebungsvariable BILDBAND_EXIFTOOL, dann der Suchpfad, dann der übliche Installationsort unter Windows.
    Fehlt ExifTool, kommt das Datum aus Dateiname/Ordner bzw. dem Änderungsdatum."""
    import shutil
    for k in (os.environ.get('BILDBAND_EXIFTOOL'), shutil.which('exiftool'),
              os.path.join(os.environ.get('LOCALAPPDATA', ''), 'Programs', 'ExifTool', 'ExifTool.exe')):
        if k and os.path.isfile(k): return k
    return 'exiftool'
EXIFTOOL = _exiftool_finden()
AUSLASSEN = {'_Archiv'}                     # oberste Ordner, die nicht in den Index kommen
DUPLIKATE = os.path.join('_Archiv', 'Duplikate')   # wird nur für Dubletten-Hinweise gelesen

zustand = {'laeuft': False, 'schritt': '', 'fertig': 0, 'gesamt': 0, 'zeit': None}
_nochmal = False   # Einlesen angefordert, während der Index noch lief
hash_zustand = {'laeuft': False, 'fertig': 0, 'gesamt': 0, 'bytes_fertig': 0, 'bytes_gesamt': 0}
_sperre = threading.Lock()

MUSTER = [
    re.compile(r'(?<!\d)((?:19|20)\d\d)-(\d\d)-(\d\d)[_ ](\d\d)-(\d\d)-(\d\d)'),          # 2012-05-17_14-18-02
    re.compile(r'(?<!\d)((?:19|20)\d\d)(\d\d)(\d\d)[_-](\d\d)(\d\d)(\d\d)'),              # IMG_20240911_131650
    re.compile(r'(?<!\d)((?:19|20)\d\d)-(\d\d)-(\d\d)(?!\d)'),                            # 2023-05-26
    re.compile(r'(?:Vater|Mutter|Vater-Mutter|Video)_((?:19|20)\d\d)-(\d\d)_'),           # Mutter_2010-07_…
]

def _gueltig(j, m, t=1):
    return 1990 <= j <= time.localtime().tm_year and 1 <= m <= 12 and 1 <= t <= 31

def datum_aus_name(name):
    for i, mu in enumerate(MUSTER):
        m = mu.search(name)
        if not m: continue
        g = [int(x) for x in m.groups()]
        if i == 3:
            if _gueltig(g[0], g[1]): return f'{g[0]:04d}-{g[1]:02d}-01 00:00:00'
            continue
        if not _gueltig(*g[:3]): continue
        if len(g) == 6: return f'{g[0]:04d}-{g[1]:02d}-{g[2]:02d} {g[3]:02d}:{g[4]:02d}:{g[5]:02d}'
        return f'{g[0]:04d}-{g[1]:02d}-{g[2]:02d} 00:00:00'
    return None

def datum_aus_ordner(ordner):
    """Ordner wie 'Orte\\Deutschland\\2018\\2018-04' oder '…\\2023-05-26' -> Monatsdatum."""
    for teil in reversed(ordner.split('\\')):
        m = re.fullmatch(r'((?:19|20)\d\d)-(\d\d)(?:-(\d\d))?(?: .*)?', teil)
        if m and _gueltig(int(m[1]), int(m[2])):
            return f'{m[1]}-{m[2]}-{m[3] or "01"} 00:00:00'
    return None

def _exif(pfade, fortschritt=True):
    """Aufnahmedatum und Kamera per exiftool (stapelweise)."""
    erg = {}
    for i in range(0, len(pfade), 2000):
        teil = pfade[i:i + 2000]
        with tempfile.NamedTemporaryFile('w', encoding='utf-8', suffix='.txt', delete=False) as f:
            f.write('\n'.join(teil)); arg = f.name
        try:
            r = subprocess.run([EXIFTOOL, '-j', '-fast2', '-charset', 'filename=utf8', '-DateTimeOriginal', '-CreateDate',
                                '-MediaCreateDate', '-Model', '-@', arg], capture_output=True, timeout=1800,
                               creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            for e in json.loads(r.stdout.decode('utf-8') or '[]'):
                erg[os.path.normcase(os.path.normpath(e['SourceFile']))] = e
        except Exception:
            pass
        finally:
            os.remove(arg)
        if fortschritt: zustand['fertig'] = min(len(pfade), i + 2000)
    return erg

def _exif_datum(e):
    for k in ('DateTimeOriginal', 'CreateDate', 'MediaCreateDate'):
        v = str(e.get(k, ''))
        m = re.match(r'((?:19|20)\d\d):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)', v)
        if m and _gueltig(int(m[1]), int(m[2]), int(m[3])):
            return f'{m[1]}-{m[2]}-{m[3]} {m[4]}:{m[5]}:{m[6]}'
    return None

def hash_datei(pfad):
    """SHA-256 des Dateiinhalts – die Identität einer Datei, unabhängig von Name und Ort."""
    with open(pfad, 'rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def _suchen(album, start_rel, auslassen=(), ordner=None):
    """Alle Bilder/Videos unter album\\start_rel: (rel, ordner, name, typ, groesse, mtime).
    Ist `ordner` eine Liste, werden dort alle besuchten Ordner (auch leere) gesammelt."""
    funde = []
    for root, ds, fs in os.walk(os.path.join(album, start_rel) if start_rel else album):
        rel_root = os.path.relpath(root, album)
        if rel_root == '.':
            ds[:] = [d for d in ds if d not in auslassen]; rel_root = ''
        ds[:] = [d for d in ds if not d.startswith('.')]
        if ordner is not None and rel_root: ordner.append(rel_root)
        for f in fs:
            ext = os.path.splitext(f)[1].lower()
            typ = 'bild' if ext in BILD else 'video' if ext in VIDEO else None
            if not typ: continue
            try: st = os.stat(os.path.join(root, f))
            except OSError: continue
            funde.append((os.path.join(rel_root, f) if rel_root else f, rel_root, f, typ, st.st_size, st.st_mtime))
        zustand['fertig'] += len(fs)
    return funde

def _umzuege_finden(album, neue, alt_zeilen):
    """Verschobene/umbenannte Dateien erkennen: neue Pfade, deren Inhalt zu einem verschwundenen Eintrag passt.
    Liefert [(alte Zeile, Fund, hash)] und {rel: hash} für alle unterwegs berechneten Hashes."""
    nach_groesse = {}
    for z in alt_zeilen: nach_groesse.setdefault(z['groesse'], []).append(z)
    umzuege, berechnet = [], {}
    for x in neue:
        kand = nach_groesse.get(x[4])
        if not kand: continue
        treffer, h = None, None
        if any(k['hash'] for k in kand):
            try: h = berechnet[x[0]] = hash_datei(os.path.join(album, x[0]))
            except OSError: continue
            treffer = next((k for k in kand if k['hash'] == h), None)
        if not treffer:   # noch ohne Hash: gleiche Größe und gleiche Änderungszeit, eindeutig
            ohne = [k for k in kand if not k['hash'] and k['mtime'] == x[5]]
            if len(ohne) == 1: treffer = ohne[0]
        if treffer:
            kand.remove(treffer); umzuege.append((treffer, x, h))
    return umzuege, berechnet

def aufbauen(album, neu=False, mit_hash=True):
    """Index anlegen oder aktualisieren. Unveränderte Dateien (Größe + Zeit) werden übernommen,
    verschobene/umbenannte Dateien behalten ihre ID. Danach werden fehlende Fingerabdrücke berechnet."""
    global _nochmal
    if not _sperre.acquire(blocking=False):
        _nochmal = True   # läuft schon (z. B. Fingerabdrücke): danach noch einmal einlesen
        return
    _nochmal = False
    try:
        t0 = time.time(); zustand.update(laeuft=True, schritt='Dateien suchen', fertig=0, gesamt=0, ergebnis=None)
        con = db.verbinden()
        if neu: con.execute('DELETE FROM dateien'); con.execute('DELETE FROM weitere'); con.commit()
        alt_zeilen = {r['rel']: r for r in con.execute('SELECT id, rel, groesse, mtime, hash, datum, kamera FROM dateien')}
        alt = {rel: (r['groesse'], r['mtime']) for rel, r in alt_zeilen.items()}
        alle_ordner = []
        if not os.path.isdir(album):
            zustand.update(schritt='Album nicht gefunden – Index unverändert'); con.close(); return
        funde = _suchen(album, '', AUSLASSEN, alle_ordner)
        if not funde and len(alt) > 20:
            # Album plötzlich leer (z. B. neue, leere Platte): Index nicht leeren, sonst gingen Zuordnungen verloren.
            # Erst Dateien zurückspielen (Sicherung) – dann gleicht der nächste Index wieder ab.
            zustand.update(schritt='Album ist leer – Index unverändert gelassen'); con.close(); return
        archiv = _suchen(album, DUPLIKATE) if os.path.isdir(os.path.join(album, DUPLIKATE)) else []
        vorhanden = {x[0] for x in funde}
        weg = [r for r in alt if r not in vorhanden]
        neue = [x for x in funde if x[0] not in alt]
        zustand.update(schritt='Verschobene Dateien erkennen', fertig=0, gesamt=len(neue))
        umzuege, berechnet = _umzuege_finden(album, neue, [alt_zeilen[r] for r in weg]) if weg and neue else ([], {})
        umgezogen = {x[0] for _, x, _ in umzuege}
        weg = [r for r in weg if r not in {z['rel'] for z, _, _ in umzuege}]
        neu_oder_geaendert = [x for x in funde if x[0] not in umgezogen and alt.get(x[0]) != (x[4], x[5])]
        # Datum: Dateiname, sonst EXIF, sonst Ordnername
        daten = {}; fuer_exif = []
        for x in neu_oder_geaendert:
            d = datum_aus_name(x[2])
            if d: daten[x[0]] = (d, None)
            else: fuer_exif.append(x)
        zustand.update(schritt='Aufnahmedaten lesen (EXIF)', fertig=0, gesamt=len(fuer_exif))
        ex = _exif([os.path.join(album, x[0]) for x in fuer_exif]) if fuer_exif else {}
        for x in fuer_exif:
            e = ex.get(os.path.normcase(os.path.normpath(os.path.join(album, x[0]))), {})
            d = _exif_datum(e) or datum_aus_ordner(x[1])
            daten[x[0]] = (d, (str(e.get('Model')).strip() or None) if e.get('Model') else None)
        zustand.update(schritt='Speichern', fertig=0, gesamt=len(neu_oder_geaendert))
        with con:
            for r in weg:
                con.execute('DELETE FROM dateien WHERE rel=?', (r,))
                db.merke_hoechste_id(con, alt_zeilen[r]['id']); vorschau.cache_entfernen(alt_zeilen[r]['id'])
            for z, x, h in umzuege:   # gleiche ID und gleicher Hash, nur neuer Ort/Name
                d = datum_aus_name(x[2]) or z['datum']
                j, m = (int(d[:4]), int(d[5:7])) if d else (None, None)
                con.execute('''UPDATE dateien SET rel=?, ordner=?, name=?, mtime=?, datum=?, jahr=?, monat=?,
                               hash=COALESCE(?, hash) WHERE id=?''', (x[0], x[1], x[2], x[5], d, j, m, h, z['id']))
            nid = db.naechste_id(con)   # IDs gelöschter Dateien werden nicht neu vergeben
            for x in neu_oder_geaendert:
                d, kam = daten.get(x[0], (None, None))
                j, m = (int(d[:4]), int(d[5:7])) if d else (None, None)
                did = None
                if x[0] not in alt: did = nid; nid += 1
                con.execute('''INSERT INTO dateien(id, rel, ordner, name, typ, groesse, mtime, datum, jahr, monat, kamera, hash)
                               VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                               ON CONFLICT(rel) DO UPDATE SET groesse=excluded.groesse, mtime=excluded.mtime,
                               datum=excluded.datum, jahr=excluded.jahr, monat=excluded.monat, kamera=excluded.kamera,
                               hash_alt=COALESCE(dateien.hash, dateien.hash_alt), hash=excluded.hash''',
                            (did, x[0], x[1], x[2], x[3], x[4], x[5], d, j, m, kam, berechnet.get(x[0])))
            con.execute('DELETE FROM verzeichnisse')
            con.executemany('INSERT OR IGNORE INTO verzeichnisse VALUES(?)', [(o,) for o in alle_ordner])
            # Archiv-Dubletten: nur Ort und Hash, unveränderte behalten ihren Hash
            alt_w = {r['rel']: (r['groesse'], r['mtime']) for r in con.execute('SELECT rel, groesse, mtime FROM weitere')}
            da_w = {x[0] for x in archiv}
            for r in alt_w:
                if r not in da_w: con.execute('DELETE FROM weitere WHERE rel=?', (r,))
            for x in archiv:
                if alt_w.get(x[0]) != (x[4], x[5]):
                    con.execute('INSERT OR REPLACE INTO weitere(rel, name, groesse, mtime, hash) VALUES(?,?,?,?,NULL)',
                                (x[0], x[2], x[4], x[5]))
            con.execute("INSERT OR REPLACE INTO info VALUES('index_zeit', ?)", (time.strftime('%Y-%m-%d %H:%M:%S'),))
        con.close()
        zustand.update(schritt=f'fertig: {len(funde)} Dateien, {len(neu_oder_geaendert)} neu/geändert, '
                               f'{len(umzuege)} verschoben/umbenannt, {len(weg)} entfernt',
                       zeit=round(time.time() - t0),
                       ergebnis={'dateien': len(funde), 'neu': len(neu_oder_geaendert), 'verschoben': len(umzuege), 'entfernt': len(weg)})
        zustand['laeuft'] = False
        if mit_hash: fingerabdruecke(album)
        try:
            from . import tags
            n, w = tags.ordner_tags_abgleichen()   # Ordnernamen als Tags auf den Stand des Albums bringen
            if n or w: print(f'Ordner-Tags: {n} vergeben, {w} entfernt', flush=True)
        except Exception as e:
            print(f'Ordner-Tags nicht abgeglichen: {e}', flush=True)
    finally:
        zustand['laeuft'] = False
        _sperre.release()
    if _nochmal: aufbauen(album, mit_hash=mit_hash)   # wurde währenddessen angefordert

def fingerabdruecke(album):
    """Fehlende SHA-256 berechnen, kleine Dateien zuerst (Bilder sind so schnell fertig, große Videos zuletzt).
    Läuft im Hintergrund, Fortschritt wird laufend gespeichert und übersteht einen Neustart."""
    con = db.verbinden()
    try:
        from . import tags
        offen = [('dateien', r['id'], r['rel'], r['groesse'], r['mtime'], r['hash_alt']) for r in
                 con.execute('SELECT id, rel, groesse, mtime, hash_alt FROM dateien WHERE hash IS NULL')]
        offen += [('weitere', None, r['rel'], r['groesse'], r['mtime'], None) for r in
                  con.execute('SELECT rel, groesse, mtime FROM weitere WHERE hash IS NULL')]
        offen.sort(key=lambda o: o[3] or 0)   # kleine Dateien zuerst
        hash_zustand.update(laeuft=bool(offen), fertig=0, gesamt=len(offen), bytes_gesamt=sum(o[3] or 0 for o in offen), bytes_fertig=0)
        letzte = time.time()
        for tab, did, rel, groesse, mtime, h_alt in offen:
            try: h = hash_datei(os.path.join(album, rel))
            except OSError: h = None
            if h:   # nur speichern, wenn sich die Datei inzwischen nicht verändert hat
                if tab == 'dateien':
                    n = con.execute('UPDATE dateien SET hash=?, hash_alt=NULL WHERE id=? AND groesse=? AND mtime=?',
                                    (h, did, groesse, mtime)).rowcount
                    if n and h_alt: tags.uebertragen(con, h_alt, h)   # bearbeitete Datei behält Tags und Favorit
                else:
                    con.execute('UPDATE weitere SET hash=? WHERE rel=? AND groesse=? AND mtime=?', (h, rel, groesse, mtime))
            hash_zustand['fertig'] += 1; hash_zustand['bytes_fertig'] += groesse or 0
            if time.time() - letzte > 3: con.commit(); letzte = time.time()
        con.commit()
    finally:
        hash_zustand['laeuft'] = False
        con.close()
