"""Sicherung des Albums auf eine andere Platte (z. B. per USB angesteckt) und Zurückspielen im Schadensfall.

Auf der Zielplatte entsteht nur der Ordner „Bildband-Sicherung“, alles andere dort bleibt unberührt:
    Bildband-Sicherung\\Album\\…              die gelisteten Bilder und Videos, gleiche Ordnerstruktur, Originale unverändert
    Bildband-Sicherung\\_Entfernt\\<Datum>\\…  was seit der letzten Sicherung aus dem Album verschwand (nur Modus „aktualisieren“)
    Bildband-Sicherung\\Bildband-Daten\\…      Datenbank (Tags, Favoriten, Index) und Einstellungen
    Bildband-Sicherung\\sicherung.db          Verzeichnis der gesicherten Dateien mit Fingerabdruck (SHA-256)
    Bildband-Sicherung\\LIESMICH.txt

Gesichert wird, was im Index steht (ohne _Archiv: Duplikate und Papierkorb). Jede Datei wird beim Kopieren gegen
ihren Fingerabdruck geprüft. Weitere Sicherungen kopieren nur Neues; verschobene Dateien werden auf der Sicherung nur
mitverschoben. Das Album wird beim Sichern nur gelesen. Zurückspielen schreibt ins Album – nur fehlende Dateien,
nie wird dort etwas überschrieben oder gelöscht.
"""
import os, json, time, shutil, sqlite3, hashlib, string, subprocess, threading
from . import db, index

ORDNER = 'Bildband-Sicherung'
ALBUM_UNTER = 'Album'
ENTFERNT = '_Entfernt'
DATEN_UNTER = 'Bildband-Daten'
MANIFEST = 'sicherung.db'
RESERVE = 1 << 30                    # so viel Luft soll auf dem Ziel bleiben (1 GB)
TEIL = '.bbteil'                     # Endung, solange eine Datei noch kopiert wird
NEIN_FENSTER = getattr(subprocess, 'CREATE_NO_WINDOW', 0)

class SicherungFehler(Exception):
    pass

def _wach_halten(ziel, *args):
    """Führt Sichern/Zurückspielen aus und verhindert solange, dass Windows wegen Untätigkeit in den Energiesparmodus
    geht (Bildschirm darf trotzdem ausgehen). Danach gilt wieder die normale Energieeinstellung."""
    try:
        import ctypes
        setze = ctypes.windll.kernel32.SetThreadExecutionState
    except (ImportError, AttributeError, OSError): setze = None
    if setze: setze(0x80000001)               # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    try: ziel(*args)
    finally:
        if setze: setze(0x80000000)           # ES_CONTINUOUS: Sperre aufheben

class _Abbruch(Exception):
    pass

zustand = {'laeuft': False, 'art': None, 'schritt': '', 'ziel': None, 'wurzel': None, 'modus': None, 'dateien_fertig': 0, 'dateien_gesamt': 0,
           'bytes_fertig': 0, 'bytes_gesamt': 0, 'aktuell': '', 'start': None, 'ende': None,
           'fehler': [], 'fehler_anzahl': 0, 'warnungen': [], 'ergebnis': None, 'ok': None, 'abbrechen': False}
_lock = threading.Lock()

# ---------- Laufwerke ----------
_platten_cache = (0, {})
def _platten_info():
    """Laufwerksbuchstabe → Festplatte (Nummer, Anschluss, Gerätename) über Windows-Storage, damit USB-Platten und
    andere Partitionen derselben Festplatte erkannt werden. 15 s zwischengespeichert."""
    global _platten_cache
    if time.time() - _platten_cache[0] < 15: return _platten_cache[1]
    erg = _platten_info_holen()
    _platten_cache = (time.time(), erg)
    return erg

def _platten_info_holen():
    ps = ("Get-Partition | Where-Object DriveLetter | ForEach-Object { $d = Get-Disk -Number $_.DiskNumber; "
          "[pscustomobject]@{L=[string]$_.DriveLetter; N=$_.DiskNumber; Bus=[string]$d.BusType; Name=$d.FriendlyName} } | ConvertTo-Json -Compress")
    try:
        r = subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', ps], capture_output=True, text=True,
                           timeout=25, creationflags=NEIN_FENSTER, encoding='utf-8', errors='replace')
        daten = json.loads(r.stdout or '[]')
    except (OSError, ValueError, subprocess.SubprocessError):
        return {}
    if isinstance(daten, dict): daten = [daten]
    return {str(d.get('L') or '').upper(): d for d in daten if d.get('L')}

def _volume(wurzel):
    import ctypes
    name, fs = ctypes.create_unicode_buffer(261), ctypes.create_unicode_buffer(261)
    ok = ctypes.windll.kernel32.GetVolumeInformationW(ctypes.c_wchar_p(wurzel), name, 261, None, None, None, fs, 261)
    return (name.value, fs.value) if ok else ('', '')

def _test_ziele():
    """Nur für Tests: BILDBAND_SICHERUNG_ZIELE=Ordner1;Ordner2 – Ordner, die wie eigene Laufwerke behandelt werden."""
    return [os.path.abspath(p) for p in (os.environ.get('BILDBAND_SICHERUNG_ZIELE') or '').split(';') if p.strip() and os.path.isdir(p.strip())]

def laufwerke(album):
    """Alle Laufwerke mit Platz, Art (USB/intern/Netz), ob eine Sicherung darauf liegt und ob sie als Ziel taugen."""
    import ctypes
    album_lw = os.path.splitdrive(os.path.abspath(album))[0].upper().rstrip(':')
    info = _platten_info()
    album_platte = info.get(album_lw, {}).get('N')
    system_lw = (os.environ.get('SystemDrive') or 'C:')[0].upper()
    maske = ctypes.windll.kernel32.GetLogicalDrives()
    aus = []
    for i, b in enumerate(string.ascii_uppercase):
        if not (maske >> i) & 1: continue
        wurzel = f'{b}:\\'
        typ = ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(wurzel))   # 2 Wechsel, 3 fest, 4 Netz, 5 CD, 6 RAM
        if typ not in (2, 3, 4): continue
        try: u = shutil.disk_usage(wurzel)
        except OSError: continue        # z. B. leerer Kartenleser
        p = info.get(b, {})
        name, fs = _volume(wurzel)
        art = 'netz' if typ == 4 else 'usb' if (str(p.get('Bus') or '').upper() == 'USB' or typ == 2) else 'intern'
        grund = None
        if b == album_lw: grund = 'Hier liegt das Album – die Sicherung muss auf eine andere Platte.'
        elif album_platte is not None and p.get('N') == album_platte:
            grund = 'Andere Partition derselben Festplatte wie das Album – fällt die Platte aus, wäre die Sicherung mit weg.'
        aus.append({'wurzel': wurzel, 'lw': f'{b}:', 'name': name, 'geraet': p.get('Name') or '', 'art': art,
                    'dateisystem': fs, 'frei': u.free, 'gesamt': u.total, 'system': b == system_lw, 'gesperrt': grund,
                    'sicherung': sicherung_info(wurzel)})
    for t in _test_ziele():
        u = shutil.disk_usage(t)
        aus.append({'wurzel': t, 'lw': t, 'name': 'Testziel', 'geraet': '', 'art': 'test', 'dateisystem': '', 'frei': u.free,
                    'gesamt': u.total, 'system': False, 'gesperrt': None, 'sicherung': sicherung_info(t)})
    return aus

def _wurzel_pruefen(album, wurzel, fuer_sicherung=True):
    """Nur Wurzeln aus der Laufwerksliste zulassen (keine beliebigen Pfade aus der Anfrage)."""
    for l in laufwerke(album):
        if os.path.normcase(l['wurzel']) == os.path.normcase(wurzel or ''):
            if fuer_sicherung and l['gesperrt']: raise SicherungFehler(l['gesperrt'])
            return l
    raise SicherungFehler('Dieses Laufwerk ist nicht (mehr) da. Ist die Platte angesteckt?')

# ---------- Verzeichnis der Sicherung (Manifest) ----------
def _ziel(wurzel): return os.path.join(wurzel, ORDNER)

def _manifest(ziel, anlegen=False):
    p = os.path.join(ziel, MANIFEST)
    if not anlegen and not os.path.isfile(p): return None
    os.makedirs(ziel, exist_ok=True)
    con = sqlite3.connect(p, timeout=30)
    con.execute('CREATE TABLE IF NOT EXISTS dateien (rel TEXT PRIMARY KEY, hash TEXT, groesse INTEGER, mtime REAL)')
    con.execute('CREATE INDEX IF NOT EXISTS i_hash ON dateien(hash)')
    con.execute('CREATE TABLE IF NOT EXISTS info (schluessel TEXT PRIMARY KEY, wert TEXT)')
    return con

def sicherung_info(wurzel):
    """Kurzinfo zu einer vorhandenen Sicherung auf diesem Laufwerk oder None."""
    try:
        con = _manifest(_ziel(wurzel))
        if not con: return None
        try:
            i = dict(con.execute('SELECT schluessel, wert FROM info'))
            n, g = con.execute('SELECT COUNT(*), COALESCE(SUM(groesse), 0) FROM dateien').fetchone()
        finally: con.close()
        return {'ordner': _ziel(wurzel), 'zuletzt': i.get('zuletzt'), 'vollstaendig': i.get('vollstaendig') == '1',
                'quelle': i.get('quelle'), 'anzahl': n, 'bytes': g, 'daten_stand': i.get('daten_stand')}
    except (sqlite3.Error, OSError):
        return {'ordner': _ziel(wurzel), 'zuletzt': None, 'vollstaendig': False, 'quelle': None, 'anzahl': 0, 'bytes': 0, 'defekt': True}

def _ordner_groesse(p):
    s = 0
    for wurzel, _, dateien in os.walk(p):
        for d in dateien:
            try: s += os.path.getsize(os.path.join(wurzel, d))
            except OSError: pass
    return s

# ---------- Sichern: planen ----------
def _gleich(a, b):
    """a, b = (hash, groesse, mtime): gleicher Inhalt?"""
    if a[0] and b[0]: return a[0] == b[0]
    return a[1] == b[1] and abs((a[2] or 0) - (b[2] or 0)) < 2

def _album_dateien():
    con = db.verbinden()
    try: return {r['rel']: (r['hash'], r['groesse'] or 0, r['mtime']) for r in con.execute('SELECT rel, hash, groesse, mtime FROM dateien')}
    finally: con.close()

def _plan(album, wurzel, modus):
    if modus not in ('aktualisieren', 'abgleichen', 'neu'): raise SicherungFehler('Unbekannte Art der Sicherung.')
    l = _wurzel_pruefen(album, wurzel)
    ziel = _ziel(wurzel)
    quelle = _album_dateien()
    alt = {}
    con = _manifest(ziel) if modus != 'neu' else None
    if con:
        try: alt = {r[0]: (r[1], r[2] or 0, r[3]) for r in con.execute('SELECT rel, hash, groesse, mtime FROM dateien')}
        finally: con.close()
    # Alte Fassungen, die im Album nicht mehr (oder mit anderem Inhalt) an ihrem Platz liegen – Kandidaten zum Mitverschieben
    frei_nach_hash = {}
    for rel, a in alt.items():
        q = quelle.get(rel)
        if q is None and a[0]: frei_nach_hash.setdefault(a[0], []).append(rel)
    kopieren, verschieben, benutzt, gleich = [], [], set(), 0
    for rel, q in quelle.items():
        a = alt.get(rel)
        if a and _gleich(q, a): gleich += 1; continue
        kand = [k for k in frei_nach_hash.get(q[0], []) if k not in benutzt] if q[0] else []
        if kand: benutzt.add(kand[0]); verschieben.append((kand[0], rel, q))
        else: kopieren.append((rel, q))
    weg = [rel for rel, a in alt.items() if rel not in benutzt and (rel not in quelle or not _gleich(quelle[rel], a))]
    kopieren_bytes = sum(q[1] for _, q in kopieren)
    weg_bytes = sum(alt[r][1] for r in weg)
    vorhanden = os.path.isdir(ziel)
    bestehend = _ordner_groesse(ziel) if (modus == 'neu' and vorhanden) else 0
    frei = shutil.disk_usage(wurzel).free
    verfuegbar = frei + (bestehend if modus == 'neu' else weg_bytes if modus == 'abgleichen' else 0)
    db_bytes = os.path.getsize(db.DB_PFAD) if os.path.isfile(db.DB_PFAD) else 0
    benoetigt = kopieren_bytes + db_bytes + RESERVE
    info = sicherung_info(wurzel) if vorhanden else None
    return {'ziel': ziel, 'ziel_album': os.path.join(ziel, ALBUM_UNTER), 'laufwerk': l, 'modus': modus,
            'gesamt_dateien': len(quelle), 'gesamt_bytes': sum(q[1] for q in quelle.values()),
            'kopieren': len(kopieren), 'kopieren_bytes': kopieren_bytes, 'verschieben': len(verschieben),
            'entfernen': len(weg), 'entfernen_bytes': weg_bytes, 'unveraendert': gleich,
            'vorhanden': vorhanden, 'bestehend_bytes': bestehend, 'frei': frei, 'verfuegbar': verfuegbar,
            'benoetigt': benoetigt, 'reicht': verfuegbar >= benoetigt,
            'andere_quelle': bool(info and info.get('quelle') and os.path.normcase(info['quelle']) != os.path.normcase(album)),
            'quelle_alt': info.get('quelle') if info else None,
            'entfernt_bytes': _ordner_groesse(os.path.join(ziel, ENTFERNT)) if vorhanden and modus != 'neu' else 0,
            # Tags und Favoriten seit der letzten Sicherung auf dieser Platte unverändert?
            'daten_aktuell': bool(info and info.get('vollstaendig') and info.get('daten_stand')
                                  and info['daten_stand'] == _daten_fingerabdruck()),
            # False: Sicherung stammt von einer älteren Bildband-Version, die sich den Stand noch nicht gemerkt hat
            'daten_stand_bekannt': bool(info and info.get('daten_stand')),
            '_listen': (kopieren, verschieben, weg, alt)}

def planen(album, wurzel, modus):
    p = _plan(album, wurzel, modus); p.pop('_listen'); return p

# ---------- gemeinsame Helfer ----------
def _start(art, ziel, dateien, bytes_, wurzel=None, modus=None):
    with _lock:
        if zustand['laeuft']: raise SicherungFehler('Es läuft schon eine Sicherung oder ein Zurückspielen.')
        zustand.update(laeuft=True, art=art, schritt='Vorbereiten', ziel=ziel, wurzel=wurzel, modus=modus, dateien_fertig=0, dateien_gesamt=dateien,
                       bytes_fertig=0, bytes_gesamt=bytes_, aktuell='', start=time.time(), ende=None, fehler=[],
                       fehler_anzahl=0, warnungen=[], ergebnis=None, ok=None, abbrechen=False)

VERLAUF_MAX = 200   # so viele Einträge behält der Verlauf

def _verlauf_merken(ausgang, **mehr):
    """Hält einen fertigen Vorgang (Sichern/Zurückspielen) dauerhaft im Verlauf fest, das Neueste zuerst.
    ausgang: 'ok', 'probleme' (fertig, aber einzelne Dateien fehlerhaft), 'abgebrochen' oder 'fehler'."""
    try:
        eintrag = {'id': f'{time.time():.6f}', 'start': time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(zustand['start'] or time.time())),
                   'ende': time.strftime('%Y-%m-%d %H:%M:%S'), 'dauer': round(time.time() - (zustand['start'] or time.time())),
                   'art': zustand['art'], 'modus': zustand['modus'], 'ausgang': ausgang, 'meldung': zustand['ergebnis'] or '',
                   'dateien': zustand['dateien_fertig'], 'bytes': zustand['bytes_fertig'], 'fehler': zustand['fehler_anzahl'],
                   'beispiele': zustand['fehler'][:5]}
        eintrag.update(mehr)
        with _lock:
            alt = db.einstellungen().get('sicherung_verlauf') or []
            db.einstellung_speichern(sicherung_verlauf=([eintrag] + alt)[:VERLAUF_MAX])
    except Exception as e:                       # der Verlauf darf die Sicherung nie stören
        print('Sicherungsverlauf:', repr(e), flush=True)

def _verlauf_id(v):
    return v.get('id') or f"{v.get('start')}|{v.get('ende')}|{v.get('art')}"

def verlauf():
    return [dict(v, id=_verlauf_id(v)) for v in (db.einstellungen().get('sicherung_verlauf') or [])]

def verlauf_loeschen(eintrag_id):
    """Einen Eintrag aus dem Verlauf entfernen (nur die Meldung – an Album und Sicherung ändert sich nichts)."""
    with _lock:
        alt = db.einstellungen().get('sicherung_verlauf') or []
        neu = [v for v in alt if _verlauf_id(v) != eintrag_id]
        if len(neu) == len(alt): raise SicherungFehler('Dieser Eintrag ist nicht (mehr) im Verlauf.')
        db.einstellung_speichern(sicherung_verlauf=neu)
    return verlauf()

def _lw_text(l):
    return f"{l['lw']} „{l['name'] or l['geraet']}“" if (l.get('name') or l.get('geraet')) else l['lw']

def _zahl(n): return f'{n:,}'.replace(',', '.')

def _gb(b):
    if b >= 1e12: return f'{b / 1e12:.2f} TB'.replace('.', ',')
    if b >= 1e9: return f'{b / 1e9:.1f} GB'.replace('.', ',')
    return f'{max(1 if b else 0, round(b / 1e6))} MB'

def _fehler(text):
    zustand['fehler_anzahl'] += 1
    if len(zustand['fehler']) < 50: zustand['fehler'].append(text)

def _warnung(text):
    if len(zustand['warnungen']) < 50: zustand['warnungen'].append(text)

def _platte_voll(e):
    return getattr(e, 'winerror', None) in (39, 112) or getattr(e, 'errno', None) == 28

def _kopieren(quelle, ziel):
    """Kopiert mit Prüfsumme (die Quelle wird nur einmal gelesen). Liefert den SHA-256 des Inhalts."""
    os.makedirs(os.path.dirname(ziel), exist_ok=True)
    tmp = ziel + TEIL
    h = hashlib.sha256()
    try:
        with open(quelle, 'rb') as f, open(tmp, 'wb') as o:
            while True:
                if zustand['abbrechen']: raise _Abbruch()
                b = f.read(4 << 20)
                if not b: break
                h.update(b); o.write(b); zustand['bytes_fertig'] += len(b)
        st = os.stat(quelle)
        os.replace(tmp, ziel)
        os.utime(ziel, (st.st_atime, st.st_mtime))      # Änderungszeit wie im Original
    except BaseException:
        try: os.remove(tmp)
        except OSError: pass
        raise
    return h.hexdigest()

def _leere_ordner_weg(basis, rel):
    """Leer gewordene Ordner auf der Sicherung aufräumen (nur unterhalb von basis)."""
    d = os.path.dirname(rel)
    while d:
        try: os.rmdir(os.path.join(basis, d))
        except OSError: return
        d = os.path.dirname(d)

def _liesmich(ziel, album):
    text = f"""Bildband-Sicherung
==================

Dieser Ordner ist eine Sicherung des Fotoalbums „{album}“, erstellt mit Bildband.

  Album\\           alle Bilder und Videos, gleiche Ordnerstruktur wie im Original, Dateien unverändert.
                   Man kann sie auch ohne Bildband im Explorer öffnen und kopieren.
  _Entfernt\\       Dateien, die seit einer früheren Sicherung aus dem Album verschwunden sind (nach Datum).
  Bildband-Daten\\  Datenbank von Bildband (Tags, Favoriten, Index) und Einstellungen.
  sicherung.db     Verzeichnis aller gesicherten Dateien mit Prüfsumme (SHA-256).

Im Schadensfall:
  1. Platte anstecken, Bildband starten (startet auch, wenn das Album fehlt).
  2. Auf der Startseite „Sicherung“ öffnen, unten „Sicherung zurückspielen“ wählen.
     Bildband kopiert fehlende Dateien zurück, prüft jede gegen ihre Prüfsumme und übernimmt Tags und Favoriten.
  Ohne Bildband: den Inhalt von „Album“ einfach in einen neuen Album-Ordner kopieren.

Bitte in diesem Ordner nichts von Hand ändern – sonst passt das Verzeichnis nicht mehr.
"""
    try:
        with open(os.path.join(ziel, 'LIESMICH.txt'), 'w', encoding='utf-8-sig') as f: f.write(text)
    except OSError: pass

# ---------- Sichern: ausführen ----------
def starten(album, wurzel, modus):
    p = _plan(album, wurzel, modus)
    if not p['reicht']:
        raise SicherungFehler(f"Auf dem Ziel ist nicht genug Platz: nötig {_gb(p['benoetigt'])}, verfügbar {_gb(p['verfuegbar'])}.")
    _start('sichern', p['ziel'], p['kopieren'], p['kopieren_bytes'], wurzel=wurzel, modus=modus)
    threading.Thread(target=_wach_halten, args=(_sichern, album, wurzel, p), daemon=True).start()
    return {k: v for k, v in p.items() if k != '_listen'}

def _sichern(album, wurzel, p):
    kopieren, verschieben, weg, alt = p['_listen']
    ziel, modus = p['ziel'], p['modus']
    ziel_album = os.path.join(ziel, ALBUM_UNTER)
    heute = time.strftime('%Y-%m-%d_%H-%M')
    man = None
    ausgang = 'fehler'
    try:
        if modus == 'neu' and os.path.isdir(ziel):
            # nur den eigenen Ordner auf dem Ziel löschen – sonst nichts
            if os.path.basename(os.path.normpath(ziel)) != ORDNER or os.path.normcase(os.path.dirname(os.path.normpath(ziel))) != os.path.normcase(os.path.normpath(wurzel)):
                raise SicherungFehler('Unerwarteter Zielordner – abgebrochen.')
            zustand['schritt'] = 'Alte Sicherung löschen'
            shutil.rmtree(ziel)
        os.makedirs(ziel_album, exist_ok=True)
        _liesmich(ziel, album)
        man = _manifest(ziel, anlegen=True)
        with man:
            man.execute("INSERT OR REPLACE INTO info VALUES('quelle', ?)", (album,))
            man.execute("INSERT OR REPLACE INTO info VALUES('vollstaendig', '0')")
            man.execute("INSERT OR REPLACE INTO info VALUES('begonnen', ?)", (time.strftime('%Y-%m-%d %H:%M:%S'),))
        # 1. Was nicht mehr ins Album gehört: nach _Entfernt (aktualisieren) oder löschen (abgleichen)
        if weg:
            zustand['schritt'] = 'Entfernte Dateien ' + ('in „_Entfernt“ legen' if modus == 'aktualisieren' else 'aus der Sicherung löschen')
            for rel in weg:
                if zustand['abbrechen']: raise _Abbruch()
                q = os.path.join(ziel_album, rel)
                try:
                    if os.path.exists(q):
                        if modus == 'aktualisieren':
                            z = os.path.join(ziel, ENTFERNT, heute, rel)
                            os.makedirs(os.path.dirname(z), exist_ok=True)
                            os.replace(q, z)
                        else:
                            os.remove(q)
                        _leere_ordner_weg(ziel_album, rel)
                    with man: man.execute('DELETE FROM dateien WHERE rel=?', (rel,))
                except OSError as e: _fehler(f'{rel}: {e}')
        # 2. Verschobene/umbenannte Dateien auf der Sicherung nachziehen (statt neu zu kopieren)
        if verschieben:
            zustand['schritt'] = 'Verschobene Dateien nachziehen'
            for von, nach, q in verschieben:
                if zustand['abbrechen']: raise _Abbruch()
                try:
                    os.makedirs(os.path.dirname(os.path.join(ziel_album, nach)), exist_ok=True)
                    os.replace(os.path.join(ziel_album, von), os.path.join(ziel_album, nach))
                    _leere_ordner_weg(ziel_album, von)
                    a = alt[von]
                    with man:
                        man.execute('DELETE FROM dateien WHERE rel=?', (von,))
                        man.execute('INSERT OR REPLACE INTO dateien VALUES(?,?,?,?)', (nach, a[0], q[1], q[2]))
                except OSError:
                    kopieren.append((nach, q)); zustand['dateien_gesamt'] += 1; zustand['bytes_gesamt'] += q[1]
        # 3. Neues und Geändertes kopieren (mit Prüfsumme)
        zustand['schritt'] = 'Kopieren'
        letzte = time.time(); offen = 0
        for rel, q in kopieren:
            if zustand['abbrechen']: raise _Abbruch()
            zustand['aktuell'] = rel
            try:
                h = _kopieren(os.path.join(album, rel), os.path.join(ziel_album, rel))
                if q[0] and h != q[0]:
                    _warnung(f'{rel}: Inhalt hat sich seit dem letzten Einlesen geändert – die aktuelle Fassung ist gesichert.')
                man.execute('INSERT OR REPLACE INTO dateien VALUES(?,?,?,?)', (rel, h, q[1], q[2]))
                offen += 1
            except _Abbruch: raise
            except OSError as e:
                if _platte_voll(e): raise SicherungFehler('Die Zielplatte ist voll.')
                _fehler(f'{rel}: {e.strerror or e}')
            zustand['dateien_fertig'] += 1
            if offen >= 200 or time.time() - letzte > 20:     # Zwischenstand sichern: ein Abbruch verliert nichts
                man.commit(); offen = 0; letzte = time.time()
        man.commit()
        # 4. Datenbank (Tags, Favoriten, Index) und Einstellungen mitsichern
        zustand.update(schritt='Tags, Favoriten und Index sichern', aktuell='')
        daten_stand = _daten_fingerabdruck()      # vor dem Kopieren: was danach geändert wird, gilt als ungesichert
        _daten_sichern(ziel)
        n, g = man.execute('SELECT COUNT(*), COALESCE(SUM(groesse), 0) FROM dateien').fetchone()
        jetzt = time.strftime('%Y-%m-%d %H:%M:%S')
        with man:
            man.execute("INSERT OR REPLACE INTO info VALUES('zuletzt', ?)", (jetzt,))
            man.execute("INSERT OR REPLACE INTO info VALUES('vollstaendig', ?)", ('1' if not zustand['fehler_anzahl'] else '0',))
            man.execute("INSERT OR REPLACE INTO info VALUES('daten_stand', ?)", (daten_stand,))
        l = p['laufwerk']
        db.einstellung_speichern(sicherung_zuletzt={'datum': jetzt, 'laufwerk': l['lw'], 'name': l['name'] or l['geraet'],
                                                     'anzahl': n, 'bytes': g, 'fehler': zustand['fehler_anzahl']})
        zustand['ok'] = not zustand['fehler_anzahl']
        ausgang = 'ok' if zustand['ok'] else 'probleme'
        zustand['ergebnis'] = (f"Sicherung fertig: {_zahl(n)} Dateien ({_gb(g)}) in {p['ziel']}."
                               + (f" {zustand['fehler_anzahl']} Datei(en) konnten nicht gesichert werden." if zustand['fehler_anzahl'] else ''))
    except _Abbruch:
        ausgang = 'abgebrochen'
        zustand['ok'] = False
        zustand['ergebnis'] = 'Abgebrochen. Was bis dahin kopiert war, ist gesichert – „Aktualisieren“ macht später dort weiter.'
    except Exception as e:
        zustand['ok'] = False
        zustand['ergebnis'] = f'Sicherung fehlgeschlagen: {e}'
        print('Sicherung:', repr(e), flush=True)
    finally:
        if man:
            try: man.commit(); man.close()
            except sqlite3.Error: pass
        _verlauf_merken(ausgang, laufwerk=_lw_text(p['laufwerk']), ziel=ziel,
                        verschoben=len(verschieben), entfernt=len(weg))
        zustand.update(laeuft=False, ende=time.time(), schritt='Fertig', aktuell='')

def _daten_fingerabdruck():
    """Prüfsumme über Tags, Favoriten und abgeschaltete Ordner-Tags. Gleich wie bei der letzten Sicherung =
    diese Daten sind dort schon aktuell gesichert."""
    h = hashlib.sha256()
    con = db.verbinden()
    try:
        for sql in ('SELECT id, name, COALESCE(farbe, \'\') FROM tags ORDER BY id',
                    'SELECT hash, tag_id FROM datei_tags ORDER BY hash, tag_id',
                    'SELECT hash FROM favoriten ORDER BY hash',
                    'SELECT name FROM ordner_tag_aus ORDER BY name'):
            h.update(sql.encode())
            for zeile in con.execute(sql): h.update(('\x1f'.join(map(str, zeile)) + '\x1e').encode('utf-8'))
    finally: con.close()
    return h.hexdigest()

def _daten_sichern(ziel):
    d = os.path.join(ziel, DATEN_UNTER)
    os.makedirs(d, exist_ok=True)
    tmp = os.path.join(d, 'bildband.db' + TEIL)
    src = db.verbinden(); dst = sqlite3.connect(tmp)
    try: src.backup(dst)                      # stimmige Kopie, auch während Bildband läuft
    finally: dst.close(); src.close()
    os.replace(tmp, os.path.join(d, 'bildband.db'))
    if os.path.isfile(db.EINSTELLUNGEN): shutil.copy2(db.EINSTELLUNGEN, os.path.join(d, 'einstellungen.json'))

def abbrechen():
    if zustand['laeuft']: zustand['abbrechen'] = True

def stand():
    z = {k: v for k, v in zustand.items() if k != 'abbrechen'}
    z['abbrechen_angefordert'] = zustand['abbrechen']
    return z

# ---------- Zurückspielen ----------
def _zurueck_plan(album, wurzel, ziel_album):
    _wurzel_pruefen(album, wurzel, fuer_sicherung=False)
    quelle = _ziel(wurzel)
    con = _manifest(quelle)
    if not con: raise SicherungFehler('Auf diesem Laufwerk liegt keine Bildband-Sicherung.')
    try: liste = [(r[0], r[1], r[2] or 0, r[3]) for r in con.execute('SELECT rel, hash, groesse, mtime FROM dateien')]
    finally: con.close()
    ziel_album = os.path.abspath((ziel_album or '').strip() or album)
    if os.path.normcase(ziel_album).startswith(os.path.normcase(os.path.abspath(quelle))):
        raise SicherungFehler('Das Ziel darf nicht in der Sicherung selbst liegen.')
    lw = os.path.splitdrive(ziel_album)[0]
    if not lw or not os.path.isdir(lw + '\\'): raise SicherungFehler(f'Das Laufwerk {lw or "?"} gibt es nicht.')
    fehlt, vorhanden, abweichend = [], 0, []
    for rel, h, g, m in liste:
        z = os.path.join(ziel_album, rel)
        try: st = os.stat(z)
        except OSError: fehlt.append((rel, h, g, m)); continue
        if st.st_size == g: vorhanden += 1
        else: abweichend.append(rel)
    p = ziel_album
    while not os.path.isdir(p): p = os.path.dirname(p)
    frei = shutil.disk_usage(p).free
    benoetigt = sum(x[2] for x in fehlt) + RESERVE
    con = db.verbinden()
    try: lokal = con.execute('SELECT COUNT(*) FROM dateien').fetchone()[0]
    finally: con.close()
    info = sicherung_info(wurzel)
    return {'quelle': quelle, 'ziel_album': ziel_album, 'ist_album': os.path.normcase(ziel_album) == os.path.normcase(os.path.abspath(album)),
            'sicherung': info, 'gesamt': len(liste), 'fehlt': len(fehlt), 'fehlt_bytes': sum(x[2] for x in fehlt),
            'vorhanden': vorhanden, 'abweichend': len(abweichend), 'abweichend_beispiele': abweichend[:10],
            'frei': frei, 'benoetigt': benoetigt, 'reicht': frei >= benoetigt,
            'daten_da': os.path.isfile(os.path.join(quelle, DATEN_UNTER, 'bildband.db')),
            'tags_art': 'zusammenfuehren' if lokal else 'vollstaendig', '_fehlt': fehlt}

def zurueck_planen(album, wurzel, ziel_album):
    p = _zurueck_plan(album, wurzel, ziel_album); p.pop('_fehlt'); return p

def zurueck_starten(album, wurzel, ziel_album, tags=True, als_album=False, nach_album=None):
    """nach_album(neuer_pfad): wird aufgerufen, wenn das Ziel künftig als Album dienen soll."""
    p = _zurueck_plan(album, wurzel, ziel_album)
    if not p['reicht']:
        raise SicherungFehler(f"Am Ziel ist nicht genug Platz: nötig {_gb(p['benoetigt'])}, frei {_gb(p['frei'])}.")
    _start('zurueck', p['ziel_album'], p['fehlt'], p['fehlt_bytes'], wurzel=wurzel)
    threading.Thread(target=_wach_halten, args=(_zurueck, album, p, tags, als_album, nach_album), daemon=True).start()
    return {k: v for k, v in p.items() if k != '_fehlt'}

def _zurueck(album, p, tags, als_album, nach_album):
    quelle_album = os.path.join(p['quelle'], ALBUM_UNTER)
    ziel_album = p['ziel_album']
    ausgang = 'fehler'
    try:
        os.makedirs(ziel_album, exist_ok=True)
        zustand['schritt'] = 'Dateien zurückkopieren'
        for rel, h, g, m in p['_fehlt']:
            if zustand['abbrechen']: raise _Abbruch()
            zustand['aktuell'] = rel
            z = os.path.join(ziel_album, rel)
            try:
                if os.path.exists(z): continue                   # nie überschreiben
                neu = _kopieren(os.path.join(quelle_album, rel), z)
                if h and neu != h: _fehler(f'{rel}: Prüfsumme passt nicht – die Datei in der Sicherung ist beschädigt.')
            except _Abbruch: raise
            except OSError as e:
                if _platte_voll(e): raise SicherungFehler('Das Ziel ist voll.')
                _fehler(f'{rel}: {e.strerror or e}')
            zustand['dateien_fertig'] += 1
        text_tags = ''
        daten = os.path.join(p['quelle'], DATEN_UNTER, 'bildband.db')
        if tags and os.path.isfile(daten):
            zustand.update(schritt='Tags und Favoriten übernehmen', aktuell='')
            text_tags = ' ' + _daten_uebernehmen(daten, p['tags_art'])
        neues_album = ziel_album if (als_album and not p['ist_album']) else None
        if neues_album and nach_album: nach_album(neues_album)
        if p['ist_album'] or neues_album:
            zustand['schritt'] = 'Index aktualisieren'
            index.aufbauen(neues_album or album)
        zustand['ok'] = not zustand['fehler_anzahl']
        ausgang = 'ok' if zustand['ok'] else 'probleme'
        zustand['ergebnis'] = (f"Zurückgespielt:{_zahl(zustand['dateien_fertig'])} Dateien nach {ziel_album}." + text_tags
                               + (f" {zustand['fehler_anzahl']} Datei(en) mit Fehlern." if zustand['fehler_anzahl'] else '')
                               + (' Dieser Ordner ist jetzt das Album.' if neues_album else ''))
    except _Abbruch:
        ausgang = 'abgebrochen'
        zustand['ok'] = False
        zustand['ergebnis'] = 'Abgebrochen. Bereits zurückkopierte Dateien bleiben; ein erneutes Zurückspielen macht weiter.'
    except Exception as e:
        zustand['ok'] = False
        zustand['ergebnis'] = f'Zurückspielen fehlgeschlagen: {e}'
        print('Zurückspielen:', repr(e), flush=True)
    finally:
        _verlauf_merken(ausgang, laufwerk=p['quelle'], ziel=ziel_album)
        zustand.update(laeuft=False, ende=time.time(), schritt='Fertig', aktuell='')

def _daten_uebernehmen(quelle_db, art):
    """Tags und Favoriten aus der Sicherung übernehmen. Ist die eigene Datenbank leer (neuer PC, Datenbank verloren),
    wird sie komplett aus der Sicherung wiederhergestellt – dann ist auch der Index samt Fingerabdrücken sofort da."""
    if art == 'vollstaendig':
        src = sqlite3.connect(quelle_db); dst = db.verbinden()
        try: src.backup(dst)
        finally: dst.close(); src.close()
        return 'Datenbank (Tags, Favoriten, Index) aus der Sicherung wiederhergestellt.'
    con = db.verbinden()
    try:
        con.execute('ATTACH DATABASE ? AS s', (quelle_db,))
        spalten_t = {r[1] for r in con.execute('PRAGMA s.table_info(tags)')}
        spalten_dt = {r[1] for r in con.execute('PRAGMA s.table_info(datei_tags)')}
        neu_tags = 0
        with con:
            for t in con.execute('SELECT * FROM s.tags').fetchall():
                r = con.execute('SELECT id FROM tags WHERE name=?', (t['name'],)).fetchone()
                if r: tid = r['id']
                else:
                    tid = con.execute('INSERT INTO tags(name, farbe, auto) VALUES(?,?,?)',
                                      (t['name'], t['farbe'], t['auto'] if 'auto' in spalten_t else 0)).lastrowid
                    neu_tags += 1
                q = 'quelle' if 'quelle' in spalten_dt else 'NULL'
                con.execute(f'INSERT OR IGNORE INTO datei_tags(hash, tag_id, quelle) SELECT hash, ?, {q} FROM s.datei_tags WHERE tag_id=?', (tid, t['id']))
            fav = con.execute('INSERT OR IGNORE INTO favoriten(hash) SELECT hash FROM s.favoriten').rowcount
        con.execute('DETACH DATABASE s')
        return f'Tags und Favoriten ergänzt ({neu_tags} neue Tags, {max(fav, 0)} Favoriten dazu).'
    finally:
        con.close()
