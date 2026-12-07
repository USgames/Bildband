"""HTTP-Server: liefert Oberfläche, JSON-API, Vorschaubilder und Originale (nur per Datei-ID)."""
import os, json, re, time, mimetypes, threading, urllib.parse
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
import zipfile
from . import db, index, vorschau, papierkorb, ordner, tags, eingang, umwandeln, sicherung, serien, suche, karte, bearbeiten, aehnlich

WEB = os.path.join(db.PROJEKT, 'web')
STATISCH = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
            '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'}
VIDEO_MIME = {'.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
              '.avi': 'video/x-msvideo', '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg', '.wmv': 'video/x-ms-wmv', '.3gp': 'video/3gpp',
              '.mts': 'video/mp2t'}

letzte_nutzung = time.time()   # für das automatische Beenden

class Baum:
    """Ordnerbaum mit Dateianzahl (inkl. Unterordner), aus der Datenbank berechnet und zwischengespeichert."""
    def __init__(self): self.stand = None; self.kinder = {}; self.anzahl = {}; self.lock = threading.Lock()
    def holen(self, con):
        stand = con.execute("SELECT wert FROM info WHERE schluessel='index_zeit'").fetchone()
        stand = stand[0] if stand else None
        with self.lock:
            if stand != self.stand or not self.anzahl:
                kinder, anzahl = {}, {}
                zeilen = [(r['ordner'], r['n']) for r in con.execute('SELECT ordner, COUNT(*) n FROM dateien GROUP BY ordner')]
                zeilen += [(r['rel'], 0) for r in con.execute('SELECT rel FROM verzeichnisse')]   # auch leere Ordner
                for o_pfad, n in zeilen:
                    teile = o_pfad.split('\\') if o_pfad else []
                    for i in range(len(teile) + 1):
                        o = '\\'.join(teile[:i]); anzahl[o] = anzahl.get(o, 0) + n
                        if i < len(teile): kinder.setdefault(o, set()).add(teile[i])
                self.kinder, self.anzahl, self.stand = kinder, anzahl, stand
            return self.kinder, self.anzahl
BAUM = Baum()

def _dubletten_hashes(con):
    """Alle Hashes, die mehr als einmal vorkommen (im Album oder zusätzlich in _Archiv\\Duplikate)."""
    return {r[0] for r in con.execute('''SELECT hash FROM (SELECT hash FROM dateien WHERE hash IS NOT NULL
                                         UNION ALL SELECT hash FROM weitere WHERE hash IS NOT NULL)
                                         GROUP BY hash HAVING COUNT(*) > 1''')}

def _datei_json(r, dup=frozenset(), fav=frozenset()):
    j = {'id': r['id'], 'n': r['name'], 't': r['typ'], 'd': r['datum'], 'o': r['ordner']}
    if r['hash'] in dup: j['x'] = 1
    if r['hash'] in fav: j['f'] = 1
    if r['typ'] == 'video' and r['dauer'] and r['dauer'] > 0: j['l'] = r['dauer']
    return j

def _orte(con, h, ohne_id=None):
    """Alle Speicherorte eines Inhalts: Album-Dateien (mit ID) und Archiv-Dubletten (nur Pfad)."""
    orte = [{'id': r['id'], 'ordner': r['ordner'], 'name': r['name']}
            for r in con.execute('SELECT id, ordner, name FROM dateien WHERE hash=? ORDER BY rel', (h,)) if r['id'] != ohne_id]
    orte += [{'id': None, 'wid': r['rowid'], 'ordner': os.path.dirname(r['rel']), 'name': r['name'], 'archiv': True}
             for r in con.execute('SELECT rowid, rel, name FROM weitere WHERE hash=? ORDER BY rel', (h,))]
    return orte

def _album_pruefen(con, pfad):
    """Möglichen neuen Album-Ordner ansehen, nur lesend: gibt es ihn, wie viele Bilder/Videos liegen grob darin,
    und wie viele der bekannten Dateien (Stichprobe aus dem Index) liegen dort am selben Platz?"""
    pfad = (pfad or '').strip().strip('"').strip()
    if not pfad: return {'fehler': 'Bitte einen Ordner angeben.'}
    if not os.path.isabs(pfad): return {'fehler': 'Bitte den vollständigen Pfad angeben, z. B. D:\\Meine Bilder.'}
    pfad = os.path.normpath(os.path.abspath(pfad))
    if not os.path.isdir(pfad): return {'pfad': pfad, 'fehler': f'Den Ordner {pfad} gibt es nicht (oder die Platte ist nicht angeschlossen).'}
    norm = lambda p: os.path.normcase(os.path.normpath(p))
    if norm(pfad) == norm(db.DATEN) or norm(pfad).startswith(norm(db.DATEN) + os.sep) or norm(db.DATEN).startswith(norm(pfad) + os.sep):
        return {'pfad': pfad, 'fehler': 'Der Album-Ordner darf nicht der Datenordner von Bildband sein und ihn nicht enthalten.'}
    # grob zählen, höchstens ~2 Sekunden
    medien, ende, abgebrochen = 0, time.time() + 2, False
    endungen = index.BILD | index.VIDEO
    for wurzel, ordner_, dateien in os.walk(pfad):
        if wurzel == pfad: ordner_[:] = [o for o in ordner_ if o not in index.AUSLASSEN]
        medien += sum(1 for d in dateien if os.path.splitext(d)[1].lower() in endungen)
        if time.time() > ende: abgebrochen = True; break
    gesamt = con.execute('SELECT COUNT(*) FROM dateien').fetchone()[0]
    probe = [r[0] for r in con.execute('SELECT rel FROM dateien ORDER BY RANDOM() LIMIT 300')]
    gefunden = sum(1 for rel in probe if os.path.isfile(os.path.join(pfad, rel)))
    return {'pfad': pfad, 'medien': medien, 'mindestens': abgebrochen, 'index_gesamt': gesamt,
            'probe': len(probe), 'probe_gefunden': gefunden, 'gleich': norm(pfad) == norm(Handler.album or '')}

_schreib_sperre = threading.Lock()   # Löschen/Wiederherstellen nacheinander, nie gleichzeitig

def _anhang(name):
    """Content-Disposition für einen Download, auch mit Umlauten im Namen."""
    einfach = re.sub(r'[^\x20-\x7e]|["\\]', '_', name)
    return f'attachment; filename="{einfach}"; filename*=UTF-8\'\'{urllib.parse.quote(name)}'

# Ordner/Namen, die eher nicht der richtige Platz für ein Bild sind (beim Dubletten-Aufräumen weichen diese Kopien)
SCHWACH = re.compile(r'(?i)sonstig|unsicher|ohne|allgemein|import|duplikat|kopie|copy|unsortiert|neu\b|temp|download')
KOPIE = re.compile(r'(?i)(\(\d+\)|[_ -]0?\d$|kopie|copy)')

def _behalten_rang(d):
    """Je kleiner, desto eher wird diese Datei einer Dubletten-Gruppe behalten."""
    teile = d['ordner'].split('\\') if d['ordner'] else []
    stamm = os.path.splitext(d['name'])[0]
    return (sum(1 for t in teile if SCHWACH.search(t)) * 10 + (5 if KOPIE.search(stamm) else 0) + (0 if d['datum'] else 2),
            -len(teile), len(d['name']), d['id'])

def aufraeum_vorschlag(con):
    """Je Gruppe gleichen Inhalts mit mehreren Dateien im Album: eine behalten, die übrigen gehen in den Papierkorb."""
    gruppen = {}
    for r in con.execute('''SELECT id, name, ordner, datum, groesse, hash FROM dateien WHERE hash IN
                            (SELECT hash FROM dateien WHERE hash IS NOT NULL GROUP BY hash HAVING COUNT(*) > 1)'''):
        gruppen.setdefault(r['hash'], []).append(dict(r))
    vorschlag = []
    for g in gruppen.values():
        g.sort(key=_behalten_rang)
        vorschlag.append({'behalten': g[0], 'weg': g[1:]})
    vorschlag.sort(key=lambda v: -(v['behalten']['groesse'] or 0) * len(v['weg']))
    return vorschlag

class Handler(BaseHTTPRequestHandler):
    album = None
    loeschen_erlaubt = True
    server_version = 'Bildband'

    def log_message(self, fmt, *args): pass

    def _json(self, obj, code=200):
        # Nach einer Änderung am Album (verschieben, Ordner, Import, löschen): Ordner-Tags abgleichen, bevor geantwortet wird,
        # damit die Oberfläche beim Neuladen schon die passenden Tags sieht
        if code < 300 and getattr(self, '_ordner_tags_danach', False):
            self._ordner_tags_danach = False
            try: tags.ordner_tags_abgleichen()
            except Exception as e: print(f'Ordner-Tags nicht abgeglichen: {e}', flush=True)
        b = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code); self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(b))); self.send_header('Cache-Control', 'no-store'); self.end_headers()
        self.wfile.write(b)

    def _fehler(self, code, text):
        self._json({'fehler': text}, code)

    def _datei(self, pfad, mime, cache=True, herunterladen=None):
        """Liefert eine Datei aus, mit Range-Unterstützung (wichtig für Videos am Handy).
        herunterladen: Dateiname, unter dem der Browser die Datei speichern soll (statt sie anzuzeigen)."""
        groesse = os.path.getsize(pfad); start, ende = 0, groesse - 1
        rng = self.headers.get('Range'); teil = False
        if rng:
            m = re.match(r'bytes=(\d*)-(\d*)', rng)
            if m:
                if m[1]: start = int(m[1]); ende = int(m[2]) if m[2] else groesse - 1
                elif m[2]: start = max(0, groesse - int(m[2]))
                ende = min(ende, groesse - 1); teil = True
                if start > ende:
                    self.send_response(416); self.send_header('Content-Range', f'bytes */{groesse}'); self.end_headers(); return
        self.send_response(206 if teil else 200)
        self.send_header('Content-Type', mime); self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(ende - start + 1))
        if teil: self.send_header('Content-Range', f'bytes {start}-{ende}/{groesse}')
        if herunterladen: self.send_header('Content-Disposition', _anhang(herunterladen))
        self.send_header('Cache-Control', 'private, max-age=86400' if cache else 'no-store'); self.end_headers()
        with open(pfad, 'rb') as f:
            f.seek(start); rest = ende - start + 1
            try:
                while rest > 0:
                    b = f.read(min(1 << 20, rest))
                    if not b: break
                    self.wfile.write(b); rest -= len(b)
            except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
                pass

    def _hole(self, con, did):
        r = con.execute('SELECT * FROM dateien WHERE id=?', (did,)).fetchone()
        if not r: return None, None
        pfad = os.path.normpath(os.path.join(self.album, r['rel']))
        if not pfad.startswith(os.path.normpath(self.album) + os.sep) or not os.path.isfile(pfad): return r, None
        return r, pfad

    def do_GET(self):
        global letzte_nutzung
        url = urllib.parse.urlsplit(self.path); q = dict(urllib.parse.parse_qsl(url.query)); weg = url.path
        if weg != '/api/status': letzte_nutzung = time.time()   # die Statusabfrage einer offenen Seite zählt nicht als Benutzung
        try:
            if weg == '/' or weg == '/index.html': return self._datei(os.path.join(WEB, 'index.html'), STATISCH['.html'], cache=False)
            m = re.fullmatch(r'/([\w\-]+\.(?:js|css|svg|png|ico|webmanifest))', weg)
            if m:
                p = os.path.join(WEB, m[1])
                if os.path.isfile(p): return self._datei(p, STATISCH[os.path.splitext(p)[1]], cache=False)
                return self._fehler(404, 'nicht gefunden')
            m = re.fullmatch(r'/(vorschau|anzeige|original|daumenkino)/(\d+)', weg)
            if m: return self._medien(m[1], int(m[2]), q.get('laden') == '1')
            m = re.fullmatch(r'/abspielbar/(\d+)', weg)
            if m: return self._abspielbar(int(m[1]))
            m = re.fullmatch(r'/papierkorb/(vorschau|original)/(\d+)', weg)
            if m: return self._papierkorb_medien(m[1], int(m[2]))
            m = re.fullmatch(r'/eingang/(vorschau|anzeige|original)/(\d+)', weg)
            if m: return self._eingang_medien(m[1], int(m[2]))
            if weg.startswith('/api/'): return self._api(weg[5:], q)
            self._fehler(404, 'nicht gefunden')
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            pass

    def _lokal(self):
        return self.client_address[0] in ('127.0.0.1', '::1', '::ffff:127.0.0.1')

    def do_POST(self):
        global letzte_nutzung
        letzte_nutzung = time.time()
        url = urllib.parse.urlsplit(self.path); weg = url.path
        self._ordner_tags_danach = weg.startswith(('/api/ordner/', '/api/eingang/importieren', '/api/dateien/verschieben', '/api/dateien/kopieren',
                                                   '/api/dateien/archivieren')) \
            or weg in ('/api/loeschen', '/api/wiederherstellen')
        if weg == '/api/eingang/hochladen':   # Rohdaten einer Datei (nur nach daten\eingang, nicht ins Album)
            q = dict(urllib.parse.parse_qsl(url.query))
            con = db.verbinden()
            try:
                mtime = float(q['mtime']) / 1000 if q.get('mtime', '').isdigit() else None
                stand, eid = eingang.hochladen(con, self.rfile.read, int(self.headers.get('Content-Length') or 0), q.get('name', ''), mtime)
            except (ValueError, OSError) as e:
                self.close_connection = True
                return self._fehler(400, str(e))
            finally: con.close()
            return self._json({'stand': stand, 'id': eid})
        if weg == '/api/zip':   # mehrere Dateien als ZIP herunterladen (Formular, damit der Browser direkt speichert)
            laenge = int(self.headers.get('Content-Length') or 0)
            form = dict(urllib.parse.parse_qsl(self.rfile.read(laenge).decode('utf-8', 'replace'))) if laenge else {}
            ids = [int(i) for i in form.get('ids', '').split(',') if i.strip().isdigit()][:5000]
            return self._zip(ids)
        try:
            laenge = int(self.headers.get('Content-Length') or 0)
            daten = json.loads(self.rfile.read(laenge) or b'{}') if laenge else {}
        except ValueError:
            return self._fehler(400, 'ungültige Anfrage')
        if weg.startswith('/api/eingang/') or weg in ('/api/dateien/verschieben', '/api/dateien/kopieren'):
            return self._eingang_post(weg, daten)
        if weg == '/api/dateien/liste':   # nur lesen: Angaben zu bestimmten Dateien (z. B. für die Karte)
            ids = [i for i in daten.get('ids', []) if isinstance(i, int)][:5000]
            con = db.verbinden()
            try:
                dup = _dubletten_hashes(con); fav = tags.favoriten_hashes(con); zeilen = []
                for i in range(0, len(ids), 900):
                    teil = ids[i:i + 900]
                    zeilen += con.execute(f"SELECT id, name, typ, datum, ordner, hash, dauer FROM dateien WHERE id IN ({','.join('?' * len(teil))})", teil).fetchall()
            finally: con.close()
            zeilen.sort(key=lambda r: (r['datum'] is None, r['datum'] or ''), reverse=False)
            return self._json([_datei_json(r, dup, fav) for r in zeilen])
        # Bild drehen (nur EXIF-Ausrichtung eines JPEG) und Album-Dateien ins Archiv legen: ändern das Album, nur auf Klick
        if weg in ('/api/drehen', '/api/dateien/archivieren'):
            if not self.loeschen_erlaubt: return self._fehler(403, 'Änderungen am Album sind abgeschaltet (Bildband wurde mit --ohne-loeschen gestartet).')
            if not (self.headers.get('Content-Type') or '').startswith('application/json'): return self._fehler(400, 'ungültige Anfrage')
            with _schreib_sperre:
                con = db.verbinden()
                try:
                    if weg == '/api/drehen':
                        erg = {'ausrichtung': bearbeiten.drehen(con, self.album, int(daten.get('id', 0)), 'links' if daten.get('richtung') == 'links' else 'rechts')}
                    else:
                        ids = [i for i in daten.get('ids', []) if isinstance(i, int)]
                        if not ids: return self._fehler(400, 'keine Dateien angegeben')
                        erg = bearbeiten.ins_archiv(con, self.album, ids)
                        print(f"ins Archiv: {erg['ok']} Datei(en)" + (f", {len(erg['fehler'])} Fehler" if erg['fehler'] else ''), flush=True)
                except bearbeiten.BearbeitenFehler as e:
                    return self._fehler(400, str(e))
                except (OSError, ValueError) as e:
                    return self._fehler(400, f'Das hat nicht geklappt: {e}')
                finally: con.close()
            return self._json(erg)
        # Beenden nur vom PC selbst aus, nicht übers WLAN
        if weg == '/api/beenden':
            if not self._lokal(): return self._fehler(403, 'Beenden geht nur am PC.')
            self._json({'ok': True})
            print('Bildband wurde über die Oberfläche beendet.', flush=True)
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        # Sicherung auf eine andere Platte und Zurückspielen – nur am PC selbst
        if weg.startswith('/api/sicherung/'):
            if not self._lokal(): return self._fehler(403, 'Die Sicherung lässt sich nur am PC bedienen, auf dem Bildband läuft.')
            if not (self.headers.get('Content-Type') or '').startswith('application/json'): return self._fehler(400, 'ungültige Anfrage')
            was = weg[len('/api/sicherung/'):]
            try:
                if was == 'starten': return self._json(sicherung.starten(self.album, daten.get('wurzel'), daten.get('modus', 'aktualisieren')))
                if was == 'abbrechen': sicherung.abbrechen(); return self._json({'ok': True})
                if was == 'verlauf_loeschen': return self._json({'verlauf': sicherung.verlauf_loeschen(str(daten.get('id') or ''))})
                if was == 'zurueckspielen':
                    if not self.loeschen_erlaubt: return self._fehler(403, 'Änderungen am Album sind abgeschaltet (--ohne-loeschen).')
                    def neues_album(pfad):
                        db.einstellung_speichern(album=pfad); Handler.album = pfad
                    return self._json(sicherung.zurueck_starten(self.album, daten.get('wurzel'), daten.get('ziel'),
                                                                bool(daten.get('tags', True)), bool(daten.get('als_album')), neues_album))
            except sicherung.SicherungFehler as e:
                return self._fehler(409, str(e))
            return self._fehler(404, 'unbekannt')
        # Album neu einlesen (z. B. nach Kopieren im Explorer): nur lesen, unveränderte Dateien werden übersprungen
        if weg == '/api/index/neu':
            if not (self.headers.get('Content-Type') or '').startswith('application/json'): return self._fehler(400, 'ungültige Anfrage')
            if index.zustand['laeuft']: return self._json({'ok': True, 'lief_schon': True})
            if sicherung.zustand['laeuft']: return self._fehler(409, 'Gerade läuft eine Sicherung. Danach bitte noch einmal.')
            if not os.path.isdir(self.album): return self._fehler(409, 'Das Album wurde nicht gefunden. Ist die Platte angesteckt?')
            spaeter = index._sperre.locked()   # Fingerabdrücke laufen noch: Einlesen folgt direkt danach
            threading.Thread(target=index.aufbauen, args=(self.album,), daemon=True).start()
            return self._json({'ok': True, 'spaeter': spaeter})
        # Album-Ordner umstellen (z. B. nach Neuinstallation oder Umzug auf eine andere Platte) – nur am PC selbst
        if weg == '/api/album/setzen':
            if not self._lokal(): return self._fehler(403, 'Den Album-Ordner kann man nur am PC ändern, auf dem Bildband läuft.')
            if not (self.headers.get('Content-Type') or '').startswith('application/json'): return self._fehler(400, 'ungültige Anfrage')
            if sicherung.zustand['laeuft']: return self._fehler(409, 'Gerade läuft eine Sicherung. Bitte warten, bis sie fertig ist.')
            if index.zustand['laeuft']: return self._fehler(409, 'Gerade wird der Index aufgebaut. Bitte kurz warten.')
            con = db.verbinden()
            try: p = _album_pruefen(con, daten.get('pfad', ''))
            finally: con.close()
            if p.get('fehler'): return self._fehler(400, p['fehler'])
            db.einstellung_speichern(album=p['pfad']); Handler.album = p['pfad']
            print(f'Album-Ordner geändert: {p["pfad"]}', flush=True)
            threading.Thread(target=index.aufbauen, args=(p['pfad'],), daemon=True).start()
            return self._json({'ok': True, 'pfad': p['pfad']})
        # Video, das der Browser nicht abspielen kann (z. B. AVI, MPG, WMV), im Standard-Videoplayer des PCs öffnen – nur am PC selbst.
        # Nur lesend; verlangt JSON, damit fremde Webseiten das nicht per einfachem Formular auslösen können.
        if weg == '/api/abspielen':
            if not self._lokal(): return self._fehler(403, 'Das geht nur am PC, auf dem Bildband läuft.')
            if not (self.headers.get('Content-Type') or '').startswith('application/json'): return self._fehler(400, 'ungültige Anfrage')
            con = db.verbinden()
            try: r, pfad = self._hole(con, int(daten.get('id', 0)))
            finally: con.close()
            if not pfad: return self._fehler(404, 'Datei nicht gefunden')
            try: os.startfile(pfad)
            except OSError as e: return self._fehler(500, f'Konnte nicht geöffnet werden: {e}')
            return self._json({'ok': True})
        if weg.startswith('/api/ordner/'):
            if not self.loeschen_erlaubt: return self._fehler(403, 'Änderungen sind abgeschaltet (Bildband wurde mit --ohne-loeschen gestartet).')
            with _schreib_sperre:
                con = db.verbinden()
                try:
                    was = weg[len('/api/ordner/'):]
                    if was == 'anlegen': erg = {'pfad': ordner.anlegen(con, self.album, daten.get('eltern', ''), daten.get('name'))}
                    elif was == 'verschieben': erg = {'pfad': ordner.verschieben(con, self.album, daten.get('pfad'), daten.get('ziel', ''), daten.get('name'))}
                    elif was == 'loeschen': erg = {'anzahl': ordner.loeschen(con, self.album, daten.get('pfad'))}
                    else: return self._fehler(404, 'unbekannte Anfrage')
                except ordner.OrdnerFehler as e:
                    return self._fehler(400, str(e))
                except (OSError, ValueError) as e:
                    return self._fehler(400, f'Das hat nicht geklappt: {e}')
                finally: con.close()
            print(f"Ordner {was}: {daten.get('pfad') or daten.get('name')}", flush=True)
            return self._json(erg)
        # Tags und Favoriten: ändern nur Bildbands eigene Datenbank, nie das Album
        if weg.startswith('/api/tags/') or weg == '/api/favorit':
            ids = [i for i in daten.get('ids', []) if isinstance(i, int)]
            with _schreib_sperre:
                con = db.verbinden()
                try:
                    was = weg[len('/api/tags/'):] if weg != '/api/favorit' else 'favorit'
                    if was == 'stand': erg = tags.stand_fuer(con, ids)   # nur lesen: Tag-Stand der gewählten Dateien
                    elif was == 'anlegen': erg = {'id': tags.anlegen(con, daten.get('name'), daten.get('farbe'))}
                    elif was == 'aendern': erg = {'id': tags.aendern(con, int(daten.get('id', 0)), daten.get('name'), daten.get('farbe'),
                                                                     bool(daten.get('zusammenfuehren')))}
                    elif was == 'loeschen': erg = {'anzahl': tags.loeschen(con, int(daten.get('id', 0)))}
                    elif was == 'zuweisen':
                        tids = [t for t in daten.get('tag_ids', []) if isinstance(t, int)]
                        erg = {'anzahl': tags.zuweisen(con, self.album, ids, tids, bool(daten.get('hinzu', True)))}
                    elif was == 'favorit': erg = {'anzahl': tags.favorit(con, self.album, ids, bool(daten.get('an', True)))}
                    else: return self._fehler(404, 'unbekannte Anfrage')
                except tags.TagFehler as e:
                    return self._fehler(400, str(e))
                except (TypeError, ValueError) as e:
                    return self._fehler(400, f'ungültige Anfrage: {e}')
                finally: con.close()
            return self._json(erg)
        if weg == '/api/papierkorb/leeren':   # endgültig – nur mit ausdrücklicher Bestätigung und nur die angezeigten Einträge
            if not self.loeschen_erlaubt: return self._fehler(403, 'Löschen ist abgeschaltet (Bildband wurde mit --ohne-loeschen gestartet).')
            ids = [i for i in daten.get('ids', []) if isinstance(i, int)]
            if daten.get('bestaetigt') is not True or not ids: return self._fehler(400, 'Leeren muss bestätigt werden.')
            with _schreib_sperre:
                con = db.verbinden()
                try: erg = papierkorb.leeren(con, self.album, ids)
                finally: con.close()
            print(f"Papierkorb geleert: {erg['ok']} Einträge endgültig gelöscht" + (f", {len(erg['fehler'])} Fehler" if erg['fehler'] else ''), flush=True)
            return self._json(erg)
        if weg in ('/api/loeschen', '/api/wiederherstellen'):
            if not self.loeschen_erlaubt: return self._fehler(403, 'Löschen ist abgeschaltet (Bildband wurde mit --ohne-loeschen gestartet).')
            ids = [i for i in daten.get('ids', []) if isinstance(i, int)]
            archiv = [i for i in daten.get('archiv', []) if isinstance(i, int)] if weg == '/api/loeschen' else []
            if not ids and not archiv: return self._fehler(400, 'keine Dateien angegeben')
            with _schreib_sperre:
                con = db.verbinden()
                try:
                    if weg == '/api/loeschen':
                        erg = papierkorb.loeschen(con, self.album, ids)
                        if archiv:   # Kopien aus _Archiv\Duplikate (nur auf ausdrücklichen Wunsch)
                            e2 = papierkorb.loeschen_archiv(con, self.album, archiv, nur_mit_album=bool(daten.get('nur_mit_album')))
                            erg['ok'] += e2['ok']; erg['fehler'] += e2['fehler']; erg['pids'] += e2['pids']
                    else:
                        erg = papierkorb.wiederherstellen(con, self.album, ids)
                finally: con.close()
            aktion = 'in den Papierkorb verschoben' if weg == '/api/loeschen' else 'wiederhergestellt'
            print(f"{erg['ok']} Datei(en) {aktion}" + (f", {len(erg['fehler'])} Fehler" if erg['fehler'] else ''), flush=True)
            return self._json(erg)
        self._fehler(404, 'unbekannte Anfrage')

    def _eingang_post(self, weg, daten):
        ids = [i for i in daten.get('ids', []) if isinstance(i, int)]
        was = weg[len('/api/eingang/'):] if weg.startswith('/api/eingang/') else weg[len('/api/dateien/'):]
        if was == 'iphone':
            if not self._lokal(): return self._fehler(403, 'Das iPhone lässt sich nur am PC abrufen, an dem es angeschlossen ist.')
            seit = daten.get('seit') if re.fullmatch(r'\d{4}-\d\d-\d\d', str(daten.get('seit') or '')) else None
            if not eingang.iphone_holen(seit): return self._fehler(409, 'Das iPhone wird schon abgerufen.')
            return self._json({'ok': True})
        if was == 'iphone_loeschen':   # nur, was nachweislich im Album liegt; endgültig auf dem iPhone
            if not self.loeschen_erlaubt: return self._fehler(403, 'Löschen ist abgeschaltet (Bildband wurde mit --ohne-loeschen gestartet).')
            hashes = daten.get('hashes')
            if hashes is not None: hashes = [h for h in hashes if isinstance(h, str) and re.fullmatch(r'[0-9a-f]{64}', h)]
            n = eingang.iphone_loeschen(hashes)
            if n is None and hashes and daten.get('vormerken'):   # nach einem Import: läuft noch etwas, danach automatisch löschen
                return self._json({'anzahl': 0, 'vorgemerkt': eingang.iphone_loeschen_vormerken(hashes)})
            if n is None: return self._fehler(409, 'Das Smartphone ist gerade beschäftigt. Bitte warten, bis der laufende Vorgang fertig ist.')
            return self._json({'anzahl': n})
        if was == 'einstellung':   # Kästchen „Nach dem Import auf dem iPhone löschen“ merken (gilt auch nach Neustart)
            if 'iphone_nach_import_loeschen' not in daten: return self._fehler(400, 'unbekannte Einstellung')
            db.einstellung_speichern(iphone_nach_import_loeschen=bool(daten['iphone_nach_import_loeschen']))
            return self._json({'ok': True})
        if was == 'zuruecksetzen':   # Reste in daten\ aufräumen; das Album bleibt unberührt
            if not self._lokal(): return self._fehler(403, 'Zurücksetzen geht nur am PC, auf dem Bildband läuft.')
            with _schreib_sperre:   # nicht mitten in einen Import hinein
                con = db.verbinden()
                try: erg = eingang.zuruecksetzen(con, bool(daten.get('vergessen')))
                finally: con.close()
            if erg is None: return self._fehler(409, 'Am Smartphone läuft gerade etwas. Bitte warten, bis es fertig ist.')
            print(f"Import zurückgesetzt: {erg['dateien']} Datei(en), {erg['vergessen']} vergessen", flush=True)
            return self._json(erg)
        if was in ('importieren', 'verschieben', 'kopieren', 'archivieren') and not self.loeschen_erlaubt:
            return self._fehler(403, 'Änderungen am Album sind abgeschaltet (Bildband wurde mit --ohne-loeschen gestartet).')
        if not ids: return self._fehler(400, 'keine Dateien angegeben')
        with _schreib_sperre:
            con = db.verbinden()
            try:
                if was == 'verwerfen': erg = {'anzahl': eingang.verwerfen(con, ids)}
                elif was == 'importieren':
                    erg = eingang.importieren(con, self.album, ids, daten.get('art', 'import'), daten.get('ordner', ''),
                                              daten.get('basis_bild') or eingang.BASIS_BILD, daten.get('basis_video') or eingang.BASIS_VIDEO,
                                              [t for t in daten.get('tag_ids', []) if isinstance(t, int)])
                elif was == 'verschieben': erg = ordner.dateien_verschieben(con, self.album, ids, daten.get('ziel', ''))
                elif was == 'kopieren': erg = ordner.dateien_kopieren(con, self.album, ids, daten.get('ziel', ''))
                elif was == 'archivieren': erg = eingang.archivieren(con, self.album, ids)   # Serienbilder nach _Archiv\Duplikate\Serien
                else: return self._fehler(404, 'unbekannte Anfrage')
            except ordner.OrdnerFehler as e:
                return self._fehler(400, str(e))
            finally: con.close()
        if was != 'verwerfen':
            print(f"{was}: {erg['ok']} Datei(en)" + (f", {len(erg['fehler'])} Fehler" if erg['fehler'] else ''), flush=True)
        return self._json(erg)

    def _zip(self, ids):
        """ZIP ohne Kompression (Fotos sind schon komprimiert), wird beim Schreiben gestreamt – auch sehr große Auswahl."""
        con = db.verbinden()
        try:
            zeilen = []
            for i in range(0, len(ids), 900):
                teil = ids[i:i + 900]
                zeilen += con.execute(f"SELECT id, rel, name FROM dateien WHERE id IN ({','.join('?' * len(teil))})", teil).fetchall()
        finally: con.close()
        if not zeilen: return self._fehler(404, 'keine Dateien gefunden')
        self.send_response(200)
        self.send_header('Content-Type', 'application/zip')
        self.send_header('Content-Disposition', _anhang(f'Bildband-{time.strftime("%Y-%m-%d_%H-%M")}.zip'))
        self.send_header('Cache-Control', 'no-store'); self.send_header('Connection', 'close'); self.end_headers()
        self.close_connection = True
        namen = set()
        try:
            with zipfile.ZipFile(self.wfile, 'w', zipfile.ZIP_STORED, allowZip64=True, strict_timestamps=False) as z:
                for r in zeilen:
                    pfad = os.path.normpath(os.path.join(self.album, r['rel']))
                    if not pfad.startswith(os.path.normpath(self.album) + os.sep) or not os.path.isfile(pfad): continue
                    name = r['name']; stamm, ext = os.path.splitext(name); i = 2
                    while name.lower() in namen: name = f'{stamm} ({i}){ext}'; i += 1
                    namen.add(name.lower())
                    z.write(pfad, name)
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, OSError):
            pass

    def _eingang_medien(self, art, eid):
        con = db.verbinden()
        try: pfad, r = eingang.pfad(con, eid)
        finally: con.close()
        if not pfad: return self._fehler(404, 'nicht im Eingang')
        if art == 'original' or (art == 'anzeige' and (r['typ'] == 'video' or not vorschau.braucht_anzeige(r['name'], r['groesse']))):
            ext = os.path.splitext(r['name'])[1].lower()
            return self._datei(pfad, VIDEO_MIME.get(ext) or mimetypes.guess_type(r['name'])[0] or 'application/octet-stream', cache=False)
        c = vorschau.erzeugen('import' if art == 'vorschau' else 'importanzeige', eid, pfad, r['typ'])
        if not c: return self._datei(os.path.join(WEB, 'fehlt.svg'), STATISCH['.svg'], cache=False)
        self._datei(c, 'image/jpeg', cache=False)

    def _papierkorb_medien(self, art, pid):
        con = db.verbinden()
        try: pfad, p = papierkorb.pfad(con, self.album, pid)
        finally: con.close()
        if not pfad: return self._fehler(404, 'nicht im Papierkorb')
        if art == 'original':
            ext = os.path.splitext(p['name'])[1].lower()
            return self._datei(pfad, VIDEO_MIME.get(ext) or mimetypes.guess_type(p['name'])[0] or 'application/octet-stream', cache=False)
        c = vorschau.erzeugen('papierkorb', pid, pfad, p['typ'])
        if not c: return self._datei(os.path.join(WEB, 'fehlt.svg'), STATISCH['.svg'], cache=False)
        self._datei(c, 'image/jpeg', cache=False)

    def _abspielbar(self, did):
        """Browsertaugliche Fassung eines Videos (umgewandelt mit ffmpeg, im Cache). Ist sie noch nicht fertig,
        wird die laufende Umwandlung mitgelesen – so startet das Video nach wenigen Sekunden."""
        global letzte_nutzung
        if umwandeln.fertig(did): return self._datei(umwandeln.ziel_pfad(did), 'video/mp4', cache=False)
        if not umwandeln.ffmpeg(): return self._fehler(404, 'ffmpeg ist nicht installiert')
        con = db.verbinden()
        try: r, pfad = self._hole(con, did)
        finally: con.close()
        if not pfad or r['typ'] != 'video': return self._fehler(404, 'Datei nicht gefunden')
        umwandeln.starten(did, pfad, r['dauer'] if (r['dauer'] or 0) > 0 else 0)
        self.send_response(200)
        self.send_header('Content-Type', 'video/mp4'); self.send_header('Cache-Control', 'no-store')
        self.send_header('Connection', 'close'); self.end_headers()
        self.close_connection = True
        def aktiv():
            global letzte_nutzung
            letzte_nutzung = time.time()
        try: umwandeln.mitlesen(did, self.wfile.write, aktiv)
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, OSError): pass

    def _medien(self, art, did, laden=False):
        con = db.verbinden()
        try:
            r, pfad = self._hole(con, did)
            if pfad and r['typ'] == 'video' and r['dauer'] is None and art in ('vorschau', 'daumenkino'):
                d = vorschau.video_dauer(pfad)   # Länge einmal ermitteln und merken
                with con: con.execute('UPDATE dateien SET dauer=? WHERE id=?', (d if d is not None else -1, did))
        finally: con.close()
        if not pfad: return self._fehler(404, 'Datei nicht gefunden')
        ext = os.path.splitext(r['name'])[1].lower()
        if art == 'daumenkino':
            if r['typ'] != 'video': return self._fehler(404, 'kein Video')
            c = vorschau.daumenkino(did, pfad)
            if not c: return self._fehler(404, 'keine Vorschau möglich')
            return self._datei(c, 'image/jpeg')
        if art == 'original':
            mime = VIDEO_MIME.get(ext) or mimetypes.guess_type(r['name'])[0] or 'application/octet-stream'
            return self._datei(pfad, mime, herunterladen=r['name'] if laden else None)
        if art == 'anzeige' and (r['typ'] == 'video' or not vorschau.braucht_anzeige(r['name'], r['groesse'])):
            return self._datei(pfad, mimetypes.guess_type(r['name'])[0] or 'image/jpeg')
        c = vorschau.erzeugen(art, did, pfad, r['typ'])
        if not c: return self._datei(os.path.join(WEB, 'fehlt.svg'), STATISCH['.svg'], cache=False)
        self._datei(c, 'image/jpeg')

    def _api(self, was, q):
        con = db.verbinden()
        try:
            if was == 'status':
                n = con.execute('SELECT COUNT(*) FROM dateien').fetchone()[0]
                pk = con.execute('SELECT COUNT(*) FROM papierkorb').fetchone()[0]
                return self._json({'index': index.zustand, 'hash': index.hash_zustand, 'anzahl': n, 'lokal': self._lokal(),
                                   'loeschen': self.loeschen_erlaubt, 'papierkorb': pk,
                                   'eingang': eingang.anzahl(con), 'iphone': eingang.iphone_zustand,
                                   'ffmpeg': bool(umwandeln.ffmpeg()), 'album_fehlt': not os.path.isdir(self.album),
                                   'album': self.album if self._lokal() else None, 'sicherung_laeuft': sicherung.zustand['laeuft']})
            if was.startswith('sicherung'):
                if not self._lokal(): return self._fehler(403, 'Die Sicherung lässt sich nur am PC bedienen, auf dem Bildband läuft.')
                try:
                    if was == 'sicherung':
                        n, g = con.execute('SELECT COUNT(*), COALESCE(SUM(groesse), 0) FROM dateien').fetchone()
                        return self._json({'laufwerke': sicherung.laufwerke(self.album), 'stand': sicherung.stand(),
                                           'zuletzt': db.einstellungen().get('sicherung_zuletzt'), 'verlauf': sicherung.verlauf(),
                                           'album': {'pfad': self.album, 'anzahl': n, 'bytes': g, 'fehlt': not os.path.isdir(self.album)}})
                    if was == 'sicherung/stand': return self._json(sicherung.stand())
                    if was == 'sicherung/plan': return self._json(sicherung.planen(self.album, q.get('wurzel'), q.get('modus', 'aktualisieren')))
                    if was == 'sicherung/zurueck_plan': return self._json(sicherung.zurueck_planen(self.album, q.get('wurzel'), q.get('ziel')))
                except sicherung.SicherungFehler as e:
                    return self._fehler(409, str(e))
            if was == 'eingang/serien':   # optisch ähnliche Aufnahmen im Eingang (nur Vorschlag)
                return self._json({'serien': serien.finden(con, eingang.pfad)})
            if was == 'eingang/geraet':   # nur lesen: welches Smartphone hängt gerade per USB am PC?
                return self._json({'name': eingang.geraet_name()})
            if was == 'ordner/serien':    # dasselbe für die Bilder direkt in einem Album-Ordner (läuft im Hintergrund)
                pfad = q.get('pfad', '').strip('\\'); z = serien.album_zustand
                if q.get('start') == '1' and not (z['laeuft'] and z['pfad'] == pfad):
                    if not serien.album_starten(self.album, pfad): return self._fehler(409, 'Gerade wird ein anderer Ordner durchsucht. Bitte kurz warten.')
                return self._json(z if z['pfad'] == pfad else {'laeuft': False, 'pfad': pfad, 'ergebnis': None})
            if was == 'suche':
                s = suche.suchen(con, q.get('q', ''))
                dup = _dubletten_hashes(con); fav = tags.favoriten_hashes(con)
                return self._json({'ordner': s['ordner'], 'dateien': [_datei_json(r, dup, fav) for r in s['dateien']], 'mehr': s['mehr']})
            if was == 'andiesemtag':
                dup = _dubletten_hashes(con); fav = tags.favoriten_hashes(con)
                return self._json([_datei_json(r, dup, fav) for r in suche.an_diesem_tag(con)])
            if was == 'rueckblick':
                dup = _dubletten_hashes(con); fav = tags.favoriten_hashes(con)
                return self._json([_datei_json(r, dup, fav) for r in suche.rueckblick(con)])
            if was == 'sortierhilfe':
                dup = _dubletten_hashes(con); fav = tags.favoriten_hashes(con)
                gr = suche.sortierhilfe(con, q.get('pfad', eingang.IMPORT_ORDNER).strip('\\'))
                return self._json([{'von': g['von'], 'bis': g['bis'], 'vorschlaege': g['vorschlaege'],
                                    'dateien': [_datei_json(r, dup, fav) for r in g['dateien']]} for g in gr])
            if was == 'karte':            # Positionen für die Karte; fehlende werden im Hintergrund nachgelesen
                if karte.offen(con) and not karte.zustand['laeuft'] and os.path.isdir(self.album): karte.einlesen(self.album)
                return self._json({'punkte': karte.punkte(con), 'zustand': karte.zustand})
            if was == 'album/pruefen':   # neuen Album-Ordner vorab ansehen (nur lesen)
                if not self._lokal(): return self._fehler(403, 'Den Album-Ordner kann man nur am PC ändern, auf dem Bildband läuft.')
                return self._json(_album_pruefen(con, q.get('pfad', '')))
            m = re.fullmatch(r'video/(\d+)', was)   # Stand der Umwandlung eines Videos fürs Abspielen im Browser
            if m: return self._json(umwandeln.stand(int(m[1])))
            if was == 'eingang':
                e = db.einstellungen()
                return self._json({'dateien': eingang.liste(con), 'iphone': eingang.iphone_zustand,
                                   'iphone_zuletzt': e.get('iphone_zuletzt'), 'smartphone_name': e.get('smartphone_name'),
                                   'import_ordner': eingang.IMPORT_ORDNER,
                                   'iphone_sicher': len(eingang.iphone_sicher(con)),
                                   'iphone_nach_import_loeschen': bool(e.get('iphone_nach_import_loeschen')),
                                   'basis_bild': eingang.BASIS_BILD, 'basis_video': eingang.BASIS_VIDEO})
            if was == 'ordnerliste':   # alle Ordner (Index + live von der Platte, auch frisch im Explorer angelegte)
                kinder, _ = BAUM.holen(con)
                alle = ({o for o in kinder} | {f'{o}\\{k}' if o else k for o, ks in kinder.items() for k in ks}) - {''}
                alle |= set(_ordner_live(self.album))
                return self._json(sorted(alle, key=str.lower))
            if was == 'unterordner':   # Ordnerwahl Schritt für Schritt: Unterordner direkt von der Platte
                pfad = q.get('pfad', '').strip('\\')
                try: basis = papierkorb._im_album(self.album, pfad) if pfad else self.album
                except ValueError: return self._fehler(400, 'ungültiger Ordner')
                if not os.path.isdir(basis): return self._fehler(404, 'Ordner nicht gefunden')
                _, anzahl = BAUM.holen(con)
                namen = []
                with os.scandir(basis) as it:
                    for e in it:
                        if e.is_dir() and not e.name.startswith('.') and not (not pfad and e.name.lower() == '_archiv'): namen.append(e.name)
                aus = []
                for n in sorted(namen, key=_ordner_sort):
                    p = f'{pfad}\\{n}' if pfad else n
                    try: hat = any(e.is_dir() and not e.name.startswith('.') for e in os.scandir(os.path.join(basis, n)))
                    except OSError: hat = False
                    aus.append({'name': n, 'pfad': p, 'anzahl': anzahl.get(p, 0), 'unter': hat})
                neu = [(a['pfad'],) for a in aus if a['pfad'] not in anzahl]
                if neu:   # im Explorer angelegt: gleich in die Ordneransicht übernehmen
                    with con: con.executemany('INSERT OR IGNORE INTO verzeichnisse VALUES(?)', neu); db.geaendert(con)
                return self._json({'pfad': pfad, 'ordner': aus})
            if was == 'papierkorb':
                return self._json(papierkorb.liste(con, self.album))
            if was == 'dubletten/aufraeumen':
                v = aufraeum_vorschlag(con)
                kurz = lambda d: {'id': d['id'], 'o': d['ordner'], 'n': d['name']}
                return self._json({'gruppen': len(v), 'dateien': sum(len(x['weg']) for x in v),
                                   'bytes': sum((x['behalten']['groesse'] or 0) * len(x['weg']) for x in v),
                                   'ids': [d['id'] for x in v for d in x['weg']],
                                   'beispiele': [{'behalten': kurz(x['behalten']), 'weg': [kurz(d) for d in x['weg']]} for x in v[:30]]})
            if was == 'dubletten/archiv':
                # Archiv-Kopien (_Archiv\Duplikate), deren Inhalt auch im Album liegt: können weg, das Album behält seine Datei
                im_album = {}
                for r in con.execute('SELECT id, ordner, name, hash FROM dateien WHERE hash IS NOT NULL ORDER BY rel'):
                    im_album.setdefault(r['hash'], r)
                weg = [r for r in con.execute('SELECT rowid, rel, groesse, hash FROM weitere WHERE hash IS NOT NULL ORDER BY groesse DESC, rel')
                       if r['hash'] in im_album]
                beispiele = []
                for r in weg[:30]:
                    a = im_album[r['hash']]
                    beispiele.append({'behalten': {'id': a['id'], 'o': a['ordner'], 'n': a['name']}, 'weg': r['rel'], 'g': r['groesse']})
                return self._json({'dateien': len(weg), 'bytes': sum(r['groesse'] or 0 for r in weg),
                                   'wids': [r['rowid'] for r in weg], 'beispiele': beispiele})
            if was == 'ordner':
                pfad = q.get('pfad', '').strip('\\')
                kinder, anzahl = BAUM.holen(con)
                imp = eingang.IMPORT_ORDNER
                if pfad and pfad not in anzahl and pfad != imp: return self._fehler(404, 'Ordner unbekannt')
                unter = [{'name': k, 'pfad': f'{pfad}\\{k}' if pfad else k, 'anzahl': anzahl[f'{pfad}\\{k}' if pfad else k]}
                         for k in sorted(kinder.get(pfad, []), key=_ordner_sort)]
                if not pfad:   # Standard-Importordner immer zuoberst, auch solange er auf der Platte noch nicht existiert
                    i = next((u for u in unter if u['name'].lower() == imp.lower()), None)
                    if i: unter.remove(i)
                    else: i = {'name': imp, 'pfad': imp, 'anzahl': 0}
                    i['import'] = True; unter.insert(0, i)
                for u in unter:   # Titelbild: erstes Bild im Ordner oder darunter
                    r = con.execute("SELECT id FROM dateien WHERE (ordner=? OR ordner LIKE ? ESCAPE '|') ORDER BY typ='video', ordner, datum LIMIT 1",
                                    (u['pfad'], _like(u['pfad']))).fetchone()
                    u['titel'] = r[0] if r else None
                dup = _dubletten_hashes(con); fav = tags.favoriten_hashes(con)
                dat = [_datei_json(r, dup, fav) for r in con.execute(
                    "SELECT id, name, typ, datum, ordner, hash, dauer FROM dateien WHERE ordner=? ORDER BY datum IS NULL, datum DESC, name DESC", (pfad,))]
                return self._json({'pfad': pfad, 'anzahl': anzahl.get(pfad, 0), 'ordner': unter, 'dateien': dat,
                                   'import': pfad.lower() == imp.lower()})
            if was == 'zeitleiste':
                jahre = {}
                for r in con.execute('SELECT jahr, monat, COUNT(*) n FROM dateien GROUP BY jahr, monat ORDER BY jahr DESC, monat DESC'):
                    j = jahre.setdefault(r['jahr'], {'jahr': r['jahr'], 'anzahl': 0, 'monate': []})
                    j['anzahl'] += r['n']; j['monate'].append({'monat': r['monat'], 'anzahl': r['n']})
                for j in jahre.values():
                    r = con.execute("SELECT id FROM dateien WHERE jahr IS ? AND typ='bild' ORDER BY datum LIMIT 1 OFFSET ?",
                                    (j['jahr'], min(5, j['anzahl'] // 2))).fetchone()
                    j['titel'] = r[0] if r else None
                return self._json(sorted(jahre.values(), key=lambda j: -(j['jahr'] or 0)))
            if was == 'zeit':
                j = q.get('jahr'); mo = q.get('monat')
                sql = 'SELECT id, name, typ, datum, ordner, hash, dauer FROM dateien WHERE '
                if j in (None, '', 'ohne'): sql += 'jahr IS NULL'; par = []
                else:
                    sql += 'jahr=?'; par = [int(j)]
                    if mo: sql += ' AND monat=?'; par.append(int(mo))
                dup = _dubletten_hashes(con); fav = tags.favoriten_hashes(con)
                return self._json([_datei_json(r, dup, fav) for r in con.execute(sql + " ORDER BY datum IS NULL, datum DESC, name DESC LIMIT 20000", par)])
            if was == 'dubletten':
                # Gruppen gleichen Inhalts, bei denen mindestens eine Datei im Album liegt; größte Platzverschwender zuerst
                dup = _dubletten_hashes(con); fav = tags.favoriten_hashes(con)
                gruppen = {}
                for r in con.execute('SELECT id, name, typ, datum, ordner, hash, dauer, groesse FROM dateien WHERE hash IS NOT NULL'):
                    if r['hash'] in dup:
                        g = gruppen.setdefault(r['hash'], {'groesse': r['groesse'], 'dateien': [], 'archiv': []})
                        g['dateien'].append(_datei_json(r))
                for r in con.execute('SELECT rowid, rel, hash FROM weitere WHERE hash IS NOT NULL'):
                    if r['hash'] in gruppen: gruppen[r['hash']]['archiv'].append({'w': r['rowid'], 'r': r['rel']})
                liste = sorted(gruppen.values(), key=lambda g: -(g['groesse'] or 0) * (len(g['dateien']) + len(g['archiv']) - 1))
                for g in liste:
                    g['dateien'].sort(key=lambda d: (d['o'], d['n'])); g['archiv'].sort(key=lambda a: a['r'])
                return self._json({'gruppen': liste, 'hash': index.hash_zustand})
            m = re.fullmatch(r'datei/(\d+)', was)
            if m:
                r = con.execute('SELECT * FROM dateien WHERE id=?', (int(m[1]),)).fetchone()
                if not r: return self._fehler(404, 'unbekannt')
                d = {k: r[k] for k in ('id', 'name', 'ordner', 'typ', 'groesse', 'datum', 'kamera')}
                d['dubletten'] = _orte(con, r['hash'], r['id']) if r['hash'] else None   # None = Fingerabdruck fehlt noch
                d['tags'], d['favorit'] = tags.zu_datei(con, r['hash'])
                try: d['ort'] = karte.position(con, self.album, r['id'])   # [lat, lon] oder None = keine Position im Bild
                except Exception: d['ort'] = None
                return self._json(d)
            if was == 'aehnlich':   # ähnliche Bilder im ganzen Album (läuft im Hintergrund, Merkmale werden gemerkt)
                did = int(q['id']) if q.get('id', '').isdigit() else 0
                if not did: return self._fehler(400, 'keine Datei angegeben')
                if q.get('start') == '1': aehnlich.starten(self.album, did)
                return self._json(aehnlich.stand(did))
            if was == 'tags':
                return self._json(tags.liste(con))
            if was == 'ordnertags':   # Ordnernamen als wählbare Tags (live von der Platte)
                return self._json(tags.ordner_tags(con, _ordner_live(self.album)))
            if was in ('tag', 'favoriten'):   # Dateien mit ALLEN angegebenen Tags, über alle Ordner hinweg
                tids = [int(x) for x in q.get('ids', '').split(',') if x.isdigit()]
                nur_fav = was == 'favoriten' or q.get('fav') == '1'
                onamen = [o for o in q.get('ordner', '').split('|') if o.strip()]   # „|“ kommt in Windows-Ordnernamen nicht vor
                if not tids and not nur_fav and not onamen: return self._json([])
                dup = _dubletten_hashes(con); fav = tags.favoriten_hashes(con)
                return self._json([_datei_json(r, dup, fav) for r in tags.dateien_mit(con, tids, nur_fav, onamen)])
            self._fehler(404, 'unbekannte Anfrage')
        finally:
            con.close()

def _ordner_live(album):
    """Alle Ordner des Albums direkt von der Platte (ohne _Archiv und versteckte), relativ zum Album."""
    aus = []
    for root, ds, _ in os.walk(album):
        rel = os.path.relpath(root, album)
        ds[:] = [d for d in ds if not d.startswith('.') and not (rel == '.' and d.lower() == '_archiv')]
        if rel != '.': aus.append(rel)
    return aus

def _like(pfad):
    return pfad.replace('|', '||').replace('%', '|%').replace('_', '|_') + '\\%'

def _ordner_sort(name):
    """Jahresordner absteigend nach den übrigen, sonst alphabetisch."""
    if re.fullmatch(r'(19|20)\d\d', name): return (1, ''.join(chr(0x10FFFF - ord(c)) for c in name))   # Jahre: neueste zuerst
    if re.match(r'(19|20)\d\d', name): return (1, name)                                               # Monate/Anlässe: chronologisch
    if name.lower().startswith('ohne'): return (2, name)
    return (0, name.lower())

class Server(ThreadingHTTPServer):
    allow_reuse_address = False   # unter Windows würde sonst ein zweiter Bildband-Start denselben Port belegen
    daemon_threads = True

def starten(album, host, port):
    Handler.album = album
    return Server((host, port), Handler)
