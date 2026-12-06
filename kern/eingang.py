"""Import-Eingang (M5): neue Bilder/Videos zuerst in daten\\eingang sammeln, dann ausgewählte ins Album kopieren.

Wege in den Eingang:  Hochladen im Browser (am iPhone: Fotoauswahl von iOS), Ziehen & Ablegen am PC,
                      oder „Vom iPhone holen“ (USB, über die Windows-Shell, nur am PC).
Ins Album:            nur auf Klick des Nutzers; es wird kopiert, geprüft (SHA-256) und nie etwas überschrieben.
Verwerfen:            löscht nur die Kopie im Eingang (daten\\), nie etwas im Album oder auf dem iPhone.
"""
import os, re, json, time, shutil, datetime, subprocess, threading
from . import db, index, vorschau
from .papierkorb import _im_album, _freier_name
from .ordner import _rel_pruefen, OrdnerFehler

ORDNER = os.path.join(db.DATEN, 'eingang')
IMPORT_ORDNER = 'Import'                         # Standardziel im Album: dort später von Hand sortieren
BASIS_BILD = os.path.join('Sonstiges', 'Allgemein')
BASIS_VIDEO = os.path.join('Videos', 'Eigene')
MAX_GROESSE = 8 * 1024 ** 3
PS_SKRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'iphone.ps1')
PS_LOESCHEN = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'iphone_loeschen.ps1')
PS_GERAET = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'geraet_suchen.ps1')
_geraet_cache = {'zeit': 0.0, 'name': None}

# USB-Abruf: iPhone/iPad oder Android-Smartphone (Modus „Dateiübertragung“); 'geraet' = Name unter „Dieser PC“, z. B. „Galaxy S23“
iphone_zustand = {'laeuft': False, 'art': 'holen', 'schritt': '', 'fertig': 0, 'gesamt': 0, 'neu': 0, 'geloescht': 0, 'fehler': None, 'ende': None, 'geraet': None}
_sperre = threading.Lock()
FEHLER = {
    'kein_geraet': 'Kein Smartphone gefunden. Bitte per Kabel anschließen und entsperren. iPhone: auf „Vertrauen“ tippen. '
                   'Android: in der USB-Meldung „Dateiübertragung“ wählen. Erscheint es im Explorer unter „Dieser PC“?',
    'gesperrt': 'Das Smartphone zeigt keine Fotos. Bitte entsperren (iPhone: „Vertrauen“ antippen, Android: „Dateiübertragung“ wählen), dann noch einmal.',
    'kopie': 'Mehrere Dateien hintereinander ließen sich nicht kopieren (zuletzt „{name}“), der Abruf wurde angehalten. Meist ist das Smartphone gesperrt: '
             'Bitte entsperrt lassen (Bildschirmsperre ggf. kurz auf „Nie“) und noch einmal „Vom Smartphone holen“ – Bereits Geholtes wird übersprungen.',
    'nicht_gefunden': '„{name}“ ist nicht mehr auf dem Smartphone (schon gelöscht?).',
    'verschieben': '„{name}“ ließ sich nicht vom Smartphone nehmen, das Löschen wurde angehalten. Ist das Smartphone entsperrt?',
    'nicht_geloescht': 'Das Smartphone hat „{name}“ nicht gelöscht (es lässt das Löschen über USB offenbar nicht zu). Bitte in der Fotos- bzw. Galerie-App löschen.',
}

def _typ(name):
    ext = os.path.splitext(name)[1].lower()
    return 'bild' if ext in index.BILD else 'video' if ext in index.VIDEO else None

def _sicherer_name(name):
    name = os.path.basename((name or '').replace('\\', '/')).strip()
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name)
    return name[:150] or 'datei'

def _datum(pfad, name, mtime=None):
    """Aufnahmedatum: Dateiname, sonst EXIF, sonst Änderungszeit der Datei (vom Gerät übermittelt)."""
    d = index.datum_aus_name(name)
    kamera = None
    if not d:
        e = next(iter(index._exif([pfad], fortschritt=False).values()), {})
        d = index._exif_datum(e)
        kamera = (str(e.get('Model')).strip() or None) if e.get('Model') else None
    if not d and mtime:
        try: d = datetime.datetime.fromtimestamp(mtime).strftime('%Y-%m-%d %H:%M:%S')
        except (OverflowError, OSError, ValueError): pass
    return d, kamera

def anzahl(con):
    return con.execute('SELECT COUNT(*) FROM eingang').fetchone()[0]

def aufnehmen(con, tmp, name, quelle, mtime=None):
    """Eine fertig geschriebene Datei (tmp, liegt schon in daten\\eingang) in den Eingang aufnehmen.
    Liefert ('neu'|'doppelt'|'ungueltig', id, hash)."""
    name = _sicherer_name(name); typ = _typ(name)
    if not typ:
        os.remove(tmp); return 'ungueltig', None, None
    h = index.hash_datei(tmp)
    with _sperre:
        alt = con.execute('SELECT id FROM eingang WHERE hash=?', (h,)).fetchone()
        if alt:
            os.remove(tmp); return 'doppelt', alt['id'], h
        d, kamera = _datum(tmp, name, mtime)
        with con:
            eid = con.execute('''INSERT INTO eingang(datei, name, typ, groesse, hash, datum, kamera, quelle, hinzugefuegt)
                                 VALUES('',?,?,?,?,?,?,?,?)''', (name, typ, os.path.getsize(tmp), h, d, kamera, quelle,
                                                                time.strftime('%Y-%m-%d %H:%M:%S'))).lastrowid
            datei = f'{eid}{os.path.splitext(name)[1].lower()}'
            os.replace(tmp, os.path.join(ORDNER, datei))
            con.execute('UPDATE eingang SET datei=? WHERE id=?', (datei, eid))
    return 'neu', eid, h

def hochladen(con, lesen, laenge, name, mtime=None):
    """Datei aus dem Browser (Rohdaten im Anfrage-Körper) in den Eingang schreiben."""
    if laenge <= 0 or laenge > MAX_GROESSE: raise ValueError('Datei ist leer oder zu groß.')
    if not _typ(name): raise ValueError(f'„{name}“ ist kein Bild oder Video.')
    os.makedirs(ORDNER, exist_ok=True)
    tmp = os.path.join(ORDNER, f'.hoch-{threading.get_ident()}-{time.time_ns()}.teil')
    try:
        with open(tmp, 'wb') as f:
            rest = laenge
            while rest > 0:
                b = lesen(min(1 << 20, rest))
                if not b: raise ValueError('Übertragung abgebrochen.')
                f.write(b); rest -= len(b)
        return aufnehmen(con, tmp, name, 'hochgeladen', mtime)[:2]
    except BaseException:
        try: os.remove(tmp)
        except OSError: pass
        raise

def pfad(con, eid):
    r = con.execute('SELECT * FROM eingang WHERE id=?', (eid,)).fetchone()
    if not r: return None, None
    p = os.path.join(ORDNER, r['datei'])
    return (p if r['datei'] and os.path.isfile(p) else None), r

def liste(con):
    """Inhalt des Eingangs, nach Aufnahmedatum. 'a' = liegt schon im Album (Ordner der ersten Kopie)."""
    aus = []
    for r in con.execute("SELECT * FROM eingang ORDER BY datum IS NULL, datum DESC, name DESC"):
        e = {'id': r['id'], 'n': r['name'], 't': r['typ'], 'd': r['datum'], 'g': r['groesse'], 'q': r['quelle']}
        if con.execute('SELECT 1 FROM iphone_bekannt WHERE hash=? AND ordner IS NOT NULL AND geloescht_am IS NULL', (r['hash'],)).fetchone():
            e['i'] = 1   # stammt per USB vom iPhone: kann dort nach dem Import gelöscht werden
        schon = con.execute('SELECT ordner FROM dateien WHERE hash=? LIMIT 1', (r['hash'],)).fetchone()
        if not schon and con.execute('SELECT 1 FROM weitere WHERE hash=?', (r['hash'],)).fetchone(): schon = {'ordner': '_Archiv'}
        if schon: e['a'] = schon['ordner'] or 'Album'
        aus.append(e)
    return aus

def verwerfen(con, ids):
    """Kopien im Eingang löschen (nur in daten\\; das Original auf dem iPhone bleibt unberührt)."""
    n = 0
    for eid in ids:
        p, r = pfad(con, int(eid))
        if not r: continue
        if p:
            try: os.remove(p)
            except OSError: continue
        with con: con.execute('DELETE FROM eingang WHERE id=?', (r['id'],))
        vorschau.cache_entfernen(r['id'], arten=('import', 'importanzeige'))
        n += 1
    return n

ARCHIV_SERIEN = os.path.join('_Archiv', 'Duplikate', 'Serien')

def archivieren(con, album, ids):
    """Ausgewählte Eingangs-Dateien (z. B. überzählige Serienbilder) nach _Archiv\\Duplikate\\Serien\\Jahr\\Jahr-Monat
    kopieren statt ins Album – nur auf ausdrücklichen Klick. Geprüft per SHA-256, nie überschrieben, danach aus dem Eingang.
    Diese Dateien erscheinen nicht im Album und werden nicht mitgesichert."""
    erg = {'ok': 0, 'fehler': []}
    for eid in ids:
        quelle, r = pfad(con, int(eid))
        if not r: continue
        if not quelle: erg['fehler'].append(f"{r['name']}: liegt nicht mehr im Eingang"); continue
        d = r['datum']
        unter = os.path.join(ARCHIV_SERIEN, d[:4], d[:7]) if d else os.path.join(ARCHIV_SERIEN, 'ohne Datum')
        teil = None
        try:
            ziel = _freier_name(_im_album(album, os.path.join(unter, _zielname(r))))
            os.makedirs(os.path.dirname(ziel), exist_ok=True)
            teil = ziel + '.teil'
            shutil.copy2(quelle, teil)
            if index.hash_datei(teil) != r['hash']: raise OSError('Kopie fehlerhaft (Prüfsumme stimmt nicht)')
            os.replace(teil, ziel); teil = None
        except (OSError, ValueError) as e:
            if teil and os.path.exists(teil):
                try: os.remove(teil)
                except OSError: pass
            erg['fehler'].append(f"{r['name']}: {e}"); continue
        rel = os.path.relpath(ziel, album); st = os.stat(ziel)
        with con:
            con.execute('INSERT OR REPLACE INTO weitere(rel, name, groesse, mtime, hash) VALUES(?,?,?,?,?)',
                        (rel, os.path.basename(rel), st.st_size, st.st_mtime, r['hash']))
        verwerfen(con, [r['id']])
        erg['ok'] += 1
    return erg

def _zielordner(art, r, ordner, basis_bild, basis_video):
    if art == 'ordner': return ordner
    if art == 'datum':
        basis = basis_video if r['typ'] == 'video' else basis_bild
        d = r['datum']
        return os.path.join(basis, d[:4], d[:7]) if d else os.path.join(basis, 'ohne Datum')
    return IMPORT_ORDNER

def _zielname(r):
    """Einheitlich wie im Album: 2024-09-11_13-16-50.jpg; ohne Datum bleibt der Originalname."""
    ext = os.path.splitext(r['name'])[1].lower()
    if r['datum'] and not r['datum'].endswith('00:00:00'):
        return r['datum'].replace(' ', '_').replace(':', '-') + ext
    return r['name']

def _schon_dort(ziel, r):
    """Liegt der Inhalt schon unter diesem Namen oder als „Name (2)“, „Name (3)“ … im Zielordner (dem Index noch unbekannt,
    z. B. nach einem abgebrochenen Import)? Erst die Größe vergleichen (schnell), nur bei gleicher Größe die Prüfsumme."""
    stamm, ext = os.path.splitext(ziel); i = 1
    kandidat = ziel
    while os.path.exists(kandidat):
        try:
            if os.path.getsize(kandidat) == r['groesse'] and index.hash_datei(kandidat) == r['hash']: return kandidat
        except OSError: pass
        i += 1; kandidat = f'{stamm} ({i}){ext}'
    return None

def importieren(con, album, ids, art='import', ordner='', basis_bild=BASIS_BILD, basis_video=BASIS_VIDEO, tag_ids=()):
    """Ausgewählte Eingangs-Dateien ins Album kopieren (geprüft per SHA-256), danach aus dem Eingang nehmen.
    Was schon im Album liegt (gleicher Inhalt), wird nicht noch einmal kopiert."""
    if art not in ('import', 'datum', 'ordner'): raise OrdnerFehler('Unbekannte Art des Imports.')
    if art == 'ordner': ordner = _rel_pruefen(ordner)
    if art == 'datum': basis_bild = _rel_pruefen(basis_bild); basis_video = _rel_pruefen(basis_video)
    tag_ids = [int(t) for t in tag_ids if con.execute('SELECT 1 FROM tags WHERE id=?', (int(t),)).fetchone()]
    erg = {'ok': 0, 'schon': 0, 'fehler': [], 'ordner': [], 'ids': [], 'hashes': []}
    nid = db.naechste_id(con)
    for eid in ids:
        quelle, r = pfad(con, int(eid))
        if not r: continue
        if not quelle: erg['fehler'].append(f"{r['name']}: liegt nicht mehr im Eingang"); continue
        try:
            for t in tag_ids:   # Tags hängen am Inhalt – gelten auch, wenn das Bild schon im Album war
                con.execute('INSERT INTO datei_tags(hash, tag_id, quelle) VALUES(?,?,NULL) '
                            'ON CONFLICT(hash, tag_id) DO UPDATE SET quelle=NULL', (r['hash'], t))
            con.commit()
            if con.execute('SELECT 1 FROM dateien WHERE hash=?', (r['hash'],)).fetchone():
                erg['schon'] += 1
            else:
                rel_ordner = _rel_pruefen(_zielordner(art, r, ordner, basis_bild, basis_video))
                ziel = _im_album(album, os.path.join(rel_ordner, _zielname(r)))
                vorhanden = _schon_dort(ziel, r)
                if vorhanden:
                    ziel = vorhanden   # identische Datei liegt schon dort (z. B. von einem abgebrochenen Import): nicht noch einmal kopieren
                else:
                    ziel = _freier_name(ziel)   # gleicher Name, anderer Inhalt (z. B. zwei Aufnahmen in derselben Sekunde)
                    os.makedirs(os.path.dirname(ziel), exist_ok=True)
                    teil = ziel + '.teil'
                    shutil.copy2(quelle, teil)
                    if index.hash_datei(teil) != r['hash']:
                        os.remove(teil); raise OSError('Kopie fehlerhaft (Prüfsumme stimmt nicht)')
                    os.replace(teil, ziel)
                rel = os.path.relpath(ziel, album); st = os.stat(ziel)
                j, m = (int(r['datum'][:4]), int(r['datum'][5:7])) if r['datum'] else (None, None)
                with con:
                    con.execute('''INSERT INTO dateien(id, rel, ordner, name, typ, groesse, mtime, datum, jahr, monat, kamera, hash)
                                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?)''',
                                (nid, rel, rel_ordner, os.path.basename(rel), r['typ'], st.st_size, st.st_mtime,
                                 r['datum'], j, m, r['kamera'], r['hash']))
                    teile = rel_ordner.split(os.sep)
                    con.executemany('INSERT OR IGNORE INTO verzeichnisse VALUES(?)', [(os.sep.join(teile[:i]),) for i in range(1, len(teile) + 1)])
                    db.geaendert(con)
                erg['ids'].append(nid); nid += 1; erg['ok'] += 1
                if rel_ordner not in erg['ordner']: erg['ordner'].append(rel_ordner)
        except (OSError, ValueError, OrdnerFehler) as e:
            erg['fehler'].append(f"{r['name']}: {e}"); continue
        erg['hashes'].append(r['hash'])   # liegt jetzt sicher im Album (für „auf dem iPhone löschen“)
        verwerfen(con, [r['id']])   # übernommen (oder schon da): Kopie im Eingang wird nicht mehr gebraucht
    return erg

# ---------- Auf dem iPhone löschen, was sicher im Album liegt ----------
SICHERUNG = os.path.join(ORDNER, '.iphone', 'sicherung')   # falls eine verschobene Datei nicht zum Album passt

def iphone_sicher(con, hashes=None):
    """Per USB geholte iPhone-Dateien, deren Inhalt (Hash) im Album liegt und die noch nicht gelöscht sind."""
    zeilen = con.execute('''SELECT b.* FROM iphone_bekannt b WHERE b.hash IS NOT NULL AND b.geloescht_am IS NULL
                            AND b.ordner IS NOT NULL AND EXISTS (SELECT 1 FROM dateien d WHERE d.hash = b.hash)
                            ORDER BY b.ordner, b.name''').fetchall()
    if hashes is not None: zeilen = [z for z in zeilen if z['hash'] in set(hashes)]
    return zeilen

# Nach einem Import gewünschtes Löschen, während noch ein Abruf/Löschen lief: wird danach automatisch gestartet
_vorgemerkt = set()
_vormerk_sperre = threading.Lock()

def iphone_loeschen_vormerken(hashes):
    """Hashes zum Löschen vormerken (läuft gerade etwas, startet es danach). Liefert die Zahl der vorgemerkten."""
    with _vormerk_sperre:
        _vorgemerkt.update(hashes)
        n = len(_vorgemerkt)
    if not iphone_zustand['laeuft']: _vorgemerkte_starten()   # inzwischen fertig geworden
    return n

def _vorgemerkte_starten():
    with _vormerk_sperre:
        if not _vorgemerkt or iphone_zustand['laeuft']: return
        hashes = list(_vorgemerkt); _vorgemerkt.clear()
    if iphone_loeschen(hashes) is None:   # doch belegt: wieder vormerken
        with _vormerk_sperre: _vorgemerkt.update(hashes)

def iphone_loeschen(hashes=None):
    """Startet im Hintergrund: sichere Dateien auf dem iPhone löschen (alle oder nur die mit diesen Hashes)."""
    if iphone_zustand['laeuft']: return None
    con = db.verbinden()
    try: zeilen = [dict(z) for z in iphone_sicher(con, hashes)]
    finally: con.close()
    if not zeilen: return 0
    iphone_zustand.update(laeuft=True, art='loeschen', schritt='Smartphone suchen …', fertig=0, gesamt=len(zeilen), neu=0, geloescht=0,
                          anderes=0, fehler=None, ende=None)
    threading.Thread(target=_loeschen_lauf, args=(zeilen,), daemon=True).start()
    return len(zeilen)

def _loeschen_lauf(zeilen):
    con = db.verbinden(); proc = None
    nach_name = {(z['ordner'], z['name']): z for z in zeilen}
    try:
        tmp = os.path.join(ORDNER, '.iphone', 'loeschen'); os.makedirs(tmp, exist_ok=True)
        liste = os.path.join(ORDNER, '.iphone', 'loeschen.txt')
        with open(liste, 'w', encoding='utf-8') as f:
            f.write('\n'.join(f"{z['ordner']}\t{z['name']}\t{z['groesse']}" for z in zeilen))
        proc = subprocess.Popen(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS_LOESCHEN,
                                 '-Liste', liste, '-Ziel', tmp, '-Endungen', ','.join(sorted(index.BILD | index.VIDEO))],
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        for zeile in proc.stdout:
            try: m = json.loads(zeile.decode('utf-8-sig').strip() or '{}')
            except ValueError: continue
            art = m.get('art')
            if art == 'geraet':
                iphone_zustand.update(geraet=m.get('name'), schritt=f"Auf „{m.get('name') or 'Smartphone'}“ löschen")
            elif art == 'fehler':
                iphone_zustand['fehler'] = FEHLER.get(m.get('code'), m.get('code')).format(name=m.get('name', ''))
                if m.get('code') == 'nicht_gefunden': iphone_zustand['fertig'] += 1
            elif art == 'anderes_geraet':   # Ordner gibt es auf diesem Gerät nicht (stammt z. B. vom iPhone, jetzt ist Android dran)
                iphone_zustand['fertig'] += 1; iphone_zustand['anderes'] = iphone_zustand.get('anderes', 0) + 1
            elif art == 'neben':   # .AAE o. Ä. ohne zugehöriges Bild mit entfernt (kein Bild, liegt nicht im Album)
                iphone_zustand['schritt'] = f"Nebendateien aufräumen: {m.get('name')}"
            elif art == 'verschoben':
                iphone_zustand['fertig'] += 1
                z = nach_name.get((m.get('ordner'), m.get('name'))); p = m.get('pfad')
                if not z or not p or not os.path.isfile(p): continue
                if index.hash_datei(p) == z['hash'] and con.execute('SELECT 1 FROM dateien WHERE hash=?', (z['hash'],)).fetchone():
                    os.remove(p)   # gleicher Inhalt liegt im Album: die verschobene Kopie wird nicht gebraucht
                else:              # passt nicht (sollte nie vorkommen): aufheben statt wegwerfen
                    os.makedirs(SICHERUNG, exist_ok=True)
                    os.replace(p, _freier_name(os.path.join(SICHERUNG, z['name'])))
                    iphone_zustand['fehler'] = f"„{z['name']}“ passte nicht zur Kopie im Album und liegt jetzt in {SICHERUNG}."
                    continue
                if m.get('geloescht'):
                    iphone_zustand['geloescht'] += 1
                    with con: con.execute('UPDATE iphone_bekannt SET geloescht_am=? WHERE schluessel=?',
                                          (time.strftime('%Y-%m-%d %H:%M:%S'), z['schluessel']))
                else:
                    iphone_zustand['fehler'] = FEHLER['nicht_geloescht'].format(name=z['name'])
        proc.wait()
        if proc.returncode and not iphone_zustand['fehler']:
            iphone_zustand['fehler'] = (proc.stderr.read().decode('utf-8', 'replace').strip()[:400] or f'Abbruch (Code {proc.returncode})')
    except Exception as e:
        iphone_zustand['fehler'] = str(e)
    finally:
        if proc and proc.poll() is None: proc.kill()
        con.close()
        print(f"Auf dem iPhone gelöscht: {iphone_zustand['geloescht']} von {len(zeilen)}", flush=True)
        iphone_zustand.update(laeuft=False, schritt='fertig', ende=time.strftime('%H:%M'))
        _vorgemerkte_starten()

# ---------- Import zurücksetzen: Reste in daten\ aufräumen (nie im Album) ----------
def zuruecksetzen(con, vergessen=False):
    """Räumt nur Bildbands eigene Arbeitsdateien auf: Zwischenkopien vom Smartphone, halbe Übertragungen (.teil),
    Dateien im Eingang ohne Eintrag (und Einträge ohne Datei), Import-Vorschaubilder ohne Eingangsbild, die letzte
    Fehlermeldung. Die Datenbank-Einträge der Bilder im Eingang, alles im Album und daten\\eingang\\.iphone\\sicherung
    (Dateien, die nicht zum Album passten) bleiben. Mit vergessen=True wird außerdem die Liste „sicher im Album,
    auf dem Smartphone noch zu löschen“ geleert – Bildband merkt sich weiter, was schon geholt wurde.
    Liefert {'dateien', 'bytes', 'vergessen'} oder None, solange am Smartphone etwas läuft."""
    import shutil
    if iphone_zustand['laeuft']: return None
    erg = {'dateien': 0, 'bytes': 0, 'vergessen': 0}
    def weg(p):
        try: g = os.path.getsize(p); os.remove(p); erg['dateien'] += 1; erg['bytes'] += g
        except OSError: pass
    # 1. Arbeitsordner des USB-Abrufs/-Löschens (außer der Sicherung nicht passender Dateien)
    iph = os.path.join(ORDNER, '.iphone')
    if os.path.isdir(iph):
        for name in os.listdir(iph):
            p = os.path.join(iph, name)
            if os.path.normcase(p) == os.path.normcase(SICHERUNG): continue
            if os.path.isdir(p):
                for wurzel, _, dateien in os.walk(p):
                    for d in dateien: weg(os.path.join(wurzel, d))
                shutil.rmtree(p, ignore_errors=True)
            else: weg(p)
    # 2. Eingang: Dateien ohne Eintrag, halbe Übertragungen; Einträge, deren Datei fehlt
    bekannt = {r['datei']: r['id'] for r in con.execute('SELECT id, datei FROM eingang')}
    if os.path.isdir(ORDNER):
        for name in os.listdir(ORDNER):
            p = os.path.join(ORDNER, name)
            if os.path.isfile(p) and name not in bekannt: weg(p)
    with con:
        for datei, eid in bekannt.items():
            if not datei or not os.path.isfile(os.path.join(ORDNER, datei)):
                con.execute('DELETE FROM eingang WHERE id=?', (eid,))
    # 3. Vorschaubilder des Imports, zu denen es kein Eingangsbild mehr gibt
    noch = {r[0] for r in con.execute('SELECT id FROM eingang')}
    for art in ('import', 'importanzeige'):
        basis = os.path.join(db.DATEN, art)
        for wurzel, _, dateien in os.walk(basis):
            for d in dateien:
                stamm = os.path.splitext(d)[0]
                if not (stamm.isdigit() and int(stamm) in noch): weg(os.path.join(wurzel, d))
    # 4. Liste „auf dem Smartphone noch zu löschen“ vergessen (Fotos bleiben auf dem Smartphone)
    if vergessen:
        with con:
            erg['vergessen'] = con.execute('UPDATE iphone_bekannt SET ordner=NULL WHERE ordner IS NOT NULL AND geloescht_am IS NULL').rowcount
    iphone_zustand.update(schritt='', fertig=0, gesamt=0, neu=0, geloescht=0, fehler=None, ende=None)
    return erg

# ---------- Welches Smartphone ist angeschlossen? (nur für die Beschriftung) ----------
def geraet_name():
    """Name des angeschlossenen Smartphones unter „Dieser PC“ (z. B. „Apple iPhone“, „Galaxy S23“) oder None.
    Höchstens alle 10 s neu nachsehen; während eines Abrufs den bekannten Namen nehmen statt die Shell zu stören."""
    if iphone_zustand['laeuft']: return iphone_zustand.get('geraet')
    if time.time() - _geraet_cache['zeit'] < 10: return _geraet_cache['name']
    name = None
    try:
        r = subprocess.run(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS_GERAET],
                           capture_output=True, timeout=30, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        name = json.loads(r.stdout.decode('utf-8-sig').strip().splitlines()[-1] or '{}').get('name')
    except (subprocess.SubprocessError, ValueError, IndexError, OSError):
        name = None
    _geraet_cache.update(zeit=time.time(), name=name)
    return name

# ---------- Vom iPhone holen (USB, Windows-Shell) ----------
def iphone_holen(seit=None):
    """Startet im Hintergrund: neue Aufnahmen vom angeschlossenen iPhone in den Eingang holen."""
    if iphone_zustand['laeuft']: return False
    iphone_zustand.update(laeuft=True, art='holen', schritt='Smartphone suchen …', fertig=0, gesamt=0, neu=0, geloescht=0, fehler=None, ende=None)
    threading.Thread(target=_iphone_lauf, args=(seit,), daemon=True).start()
    return True

def _iphone_lauf(seit):
    con = db.verbinden(); proc = None; uebersprungen = []
    try:
        os.makedirs(ORDNER, exist_ok=True)
        tmp = os.path.join(ORDNER, '.iphone'); os.makedirs(tmp, exist_ok=True)
        bekannt = os.path.join(tmp, 'bekannt.txt')
        with open(bekannt, 'w', encoding='utf-8') as f:
            f.write('\n'.join(r[0] for r in con.execute('SELECT schluessel FROM iphone_bekannt WHERE hash IS NOT NULL')))
        # Einträge ohne Prüfsumme (aus der Zeit vor dem Löschen-Feature) werden noch einmal geholt,
        # damit Bildband weiß, welche iPhone-Datei zu welchem Bild gehört; doppelte landen nicht zweimal im Eingang.
        proc = subprocess.Popen(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS_SKRIPT,
                                 '-Ziel', tmp, '-Bekannt', bekannt, '-Seit', seit or '',
                                 '-Endungen', ','.join(sorted(index.BILD | index.VIDEO))],
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        for zeile in proc.stdout:
            try: m = json.loads(zeile.decode('utf-8-sig').strip() or '{}')
            except ValueError: continue
            art = m.get('art')
            if art == 'geraet':
                iphone_zustand.update(geraet=m.get('name'), schritt=f"{m.get('name')}: Aufnahmen suchen …")
                db.einstellung_speichern(smartphone_name=m.get('name'))   # für die Beschriftung der Knöpfe
            elif art == 'suche':   # Ordner für Ordner durchsuchen (dauert beim iPhone etliche Sekunden je Ordner)
                mo = re.match(r'(\d{4})(\d{2})_', m.get('name') or '')
                iphone_zustand['schritt'] = (f"Aufnahmen suchen … Ordner {m.get('i')} von {m.get('n')}"
                                             + (f" ({mo[2]}/{mo[1]})" if mo else '') + f", bisher {m.get('gefunden', 0)} neue gefunden")
            elif art == 'gesamt': iphone_zustand.update(gesamt=m.get('n', 0), schritt='Aufnahmen holen')
            elif art == 'fehler': iphone_zustand['fehler'] = FEHLER.get(m.get('code'), m.get('code')).format(name=m.get('name', ''))
            elif art == 'uebersprungen':   # einzelne Datei ließ sich nicht kopieren: weiter, beim nächsten Abruf neuer Versuch
                iphone_zustand['fertig'] += 1; uebersprungen.append(m.get('name') or '?')
            elif art == 'datei':
                iphone_zustand['fertig'] += 1
                p = m.get('pfad'); h = None
                if p and os.path.isfile(p):
                    try:
                        stand, _, h = aufnehmen(con, p, m.get('name') or os.path.basename(p), iphone_zustand.get('geraet') or 'Smartphone', m.get('mtime'))
                        if stand == 'neu': iphone_zustand['neu'] += 1
                    except OSError as e:
                        iphone_zustand['fehler'] = f"{m.get('name')}: {e}"
                if m.get('schluessel'):   # merken: welche Datei auf dem iPhone (Ordner, Name, Größe) welchen Inhalt hat
                    with con: con.execute('''INSERT OR REPLACE INTO iphone_bekannt(schluessel, am, hash, ordner, name, groesse)
                                             VALUES(?,?,?,?,?,?)''', (m['schluessel'], time.strftime('%Y-%m-%d %H:%M:%S'), h,
                                                                       m.get('ordner'), m.get('original') or m.get('name'), m.get('groesse')))
        proc.wait()
        if proc.returncode and not iphone_zustand['fehler']:
            iphone_zustand['fehler'] = (proc.stderr.read().decode('utf-8', 'replace').strip()[:400] or f'Abbruch (Code {proc.returncode})')
        if uebersprungen and not iphone_zustand['fehler']:
            namen = ', '.join(f'„{n}“' for n in uebersprungen[:5]) + (' …' if len(uebersprungen) > 5 else '')
            iphone_zustand['fehler'] = (f"{iphone_zustand['neu']} neu geholt. {len(uebersprungen)} "
                                        f"{'Datei ließ' if len(uebersprungen) == 1 else 'Dateien ließen'} sich nicht kopieren und "
                                        f"{'wurde' if len(uebersprungen) == 1 else 'wurden'} übersprungen: {namen}. "
                                        'Beim nächsten Abruf versucht Bildband sie noch einmal.')
        if not iphone_zustand['fehler']:
            db.einstellung_speichern(iphone_zuletzt=time.strftime('%Y-%m-%d'))
    except Exception as e:
        iphone_zustand['fehler'] = str(e)
    finally:
        if proc and proc.poll() is None: proc.kill()
        con.close()
        iphone_zustand.update(laeuft=False, schritt='fertig', ende=time.strftime('%H:%M'))
        _vorgemerkte_starten()   # während des Abrufs importiert und „danach löschen“ gewählt
