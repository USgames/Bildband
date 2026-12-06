"""Tags (Schlagworte) und Favoriten. Beides hängt am Inhalts-Hash einer Datei, nicht an ihrem Pfad:
verschobene oder umbenannte Dateien behalten ihre Tags. Bildband schreibt dafür nur in die eigene Datenbank."""
import os, re, unicodedata
from . import db, index

FARBEN = ['#e0a84f', '#6fb3e0', '#8fd18f', '#e08080', '#c49be8', '#e8c46a', '#7fd6c8', '#f0a0c8', '#a8b4c4', '#d9925b']

class TagFehler(Exception):
    pass

def _name(name):
    name = ' '.join((name or '').split())
    if not name: raise TagFehler('Bitte einen Namen für den Tag angeben.')
    if len(name) > 60: raise TagFehler('Der Name ist zu lang (höchstens 60 Zeichen).')
    return name

def liste(con):
    """Alle Tags mit Anzahl der Album-Dateien, alphabetisch."""
    return [dict(r) for r in con.execute('''
        SELECT t.id, t.name, t.farbe,
               (SELECT COUNT(*) FROM dateien d JOIN datei_tags dt ON dt.hash = d.hash WHERE dt.tag_id = t.id) AS anzahl,
               (t.auto = 1 OR EXISTS(SELECT 1 FROM datei_tags dt WHERE dt.tag_id = t.id AND dt.quelle = 'ordner')) AS ordner
        FROM tags t ORDER BY t.name COLLATE NOCASE''')]

def anlegen(con, name, farbe=None):
    name = _name(name)
    alt = con.execute('SELECT id FROM tags WHERE name=?', (name,)).fetchone()
    if alt: return alt['id']                       # gibt es schon (Groß/klein egal): einfach diesen nehmen
    with con: con.execute('DELETE FROM ordner_tag_aus WHERE name=?', (name.lower(),))   # bewusst neu angelegt: Sperre aufheben
    if not farbe:
        n = con.execute('SELECT COUNT(*) FROM tags').fetchone()[0]
        farbe = FARBEN[n % len(FARBEN)]
    with con:
        return con.execute('INSERT INTO tags(name, farbe) VALUES(?,?)', (name, farbe)).lastrowid

def aendern(con, tid, name=None, farbe=None, zusammenfuehren=False):
    """Name und/oder Farbe ändern. Gibt es den neuen Namen schon, werden mit zusammenfuehren=True beide Tags
    vereint (alle Bilder bekommen den vorhandenen Tag, dieser hier verschwindet). Liefert die ID des Tags danach."""
    if not con.execute('SELECT 1 FROM tags WHERE id=?', (tid,)).fetchone(): raise TagFehler('Diesen Tag gibt es nicht mehr.')
    with con:
        if name is not None:
            name = _name(name)
            anderer = con.execute('SELECT id FROM tags WHERE name=? AND id<>?', (name, tid)).fetchone()
            alt = con.execute('SELECT name, auto FROM tags WHERE id=?', (tid,)).fetchone()
            if anderer:
                if not zusammenfuehren: raise TagFehler(f'Einen Tag „{name}“ gibt es schon.')
                ziel = anderer['id']
                # Zuordnungen übertragen; wo das Bild den Ziel-Tag schon hat, gewinnt „von Hand“ (quelle NULL)
                con.execute('''INSERT INTO datei_tags(hash, tag_id, quelle) SELECT hash, ?, NULL FROM datei_tags WHERE tag_id=?
                               ON CONFLICT(hash, tag_id) DO UPDATE SET quelle=NULL''', (ziel, tid))
                if alt['auto'] or con.execute("SELECT 1 FROM datei_tags WHERE tag_id=? AND quelle='ordner' LIMIT 1", (tid,)).fetchone():
                    con.execute('INSERT OR IGNORE INTO ordner_tag_aus VALUES(?)', (' '.join(alt['name'].split()).lower(),))
                con.execute('DELETE FROM datei_tags WHERE tag_id=?', (tid,))
                con.execute('DELETE FROM tags WHERE id=?', (tid,))
                con.execute('UPDATE tags SET auto=0 WHERE id=?', (ziel,))
                return ziel
            alt = alt['name']
            if alt.lower() != name.lower() and con.execute("SELECT 1 FROM datei_tags WHERE tag_id=? AND quelle='ordner' LIMIT 1", (tid,)).fetchone():
                # Ordner-Tag umbenannt: die Bilder behalten ihn (jetzt als eigener Tag), der Ordnername kommt nicht von selbst zurück
                con.execute('UPDATE datei_tags SET quelle=NULL WHERE tag_id=?', (tid,))
                con.execute('INSERT OR IGNORE INTO ordner_tag_aus VALUES(?)', (' '.join(alt.split()).lower(),))
            con.execute('UPDATE tags SET name=?, auto=0 WHERE id=?', (name, tid))   # umbenannt: gehört jetzt dem Nutzer
        if farbe: con.execute('UPDATE tags SET farbe=? WHERE id=?', (farbe, tid))
    return tid

def loeschen(con, tid):
    """Tag entfernen (die Bilder bleiben unberührt, nur die Zuordnung verschwindet – bei allen Bildern).
    War es ein Ordnername, wird er gesperrt und nicht wieder automatisch vergeben."""
    with con:
        t = con.execute('SELECT name, auto FROM tags WHERE id=?', (tid,)).fetchone()
        ordner = t and (t['auto'] or con.execute("SELECT 1 FROM datei_tags WHERE tag_id=? AND quelle='ordner' LIMIT 1", (tid,)).fetchone())
        if ordner: con.execute('INSERT OR IGNORE INTO ordner_tag_aus VALUES(?)', (' '.join(t['name'].split()).lower(),))
        n = con.execute('SELECT COUNT(*) FROM datei_tags WHERE tag_id=?', (tid,)).fetchone()[0]
        con.execute('DELETE FROM datei_tags WHERE tag_id=?', (tid,))
        con.execute('DELETE FROM tags WHERE id=?', (tid,))
    return n

def hashes(con, album, ids):
    """Hash je Datei-ID; fehlt er noch (Fingerabdruck nicht berechnet), wird er jetzt berechnet."""
    aus = {}
    for did in ids:
        r = con.execute('SELECT id, rel, hash, groesse, mtime FROM dateien WHERE id=?', (int(did),)).fetchone()
        if not r: continue
        h = r['hash']
        if not h:
            try: h = index.hash_datei(os.path.join(album, r['rel']))
            except OSError: continue
            with con: con.execute('UPDATE dateien SET hash=? WHERE id=?', (h, r['id']))
        aus[r['id']] = h
    return aus

def zuweisen(con, album, ids, tag_ids, hinzu=True):
    hs = set(hashes(con, album, ids).values())
    tag_ids = [int(t) for t in tag_ids if con.execute('SELECT 1 FROM tags WHERE id=?', (int(t),)).fetchone()]
    with con:
        for h in hs:
            for t in tag_ids:
                # von Hand vergeben: gilt dauerhaft, auch wenn der Tag vorher nur über den Ordner kam
                if hinzu: con.execute('INSERT INTO datei_tags(hash, tag_id, quelle) VALUES(?,?,NULL) '
                                      'ON CONFLICT(hash, tag_id) DO UPDATE SET quelle=NULL', (h, t))
                else: con.execute('DELETE FROM datei_tags WHERE hash=? AND tag_id=?', (h, t))
    return len(hs)

def favorit(con, album, ids, an=True):
    hs = set(hashes(con, album, ids).values())
    with con:
        for h in hs:
            if an: con.execute('INSERT OR IGNORE INTO favoriten VALUES(?)', (h,))
            else: con.execute('DELETE FROM favoriten WHERE hash=?', (h,))
    return len(hs)

def zu_datei(con, h):
    if not h: return [], False
    t = [dict(r) for r in con.execute('''SELECT t.id, t.name, t.farbe FROM tags t JOIN datei_tags dt ON dt.tag_id=t.id
                                         WHERE dt.hash=? ORDER BY t.name COLLATE NOCASE''', (h,))]
    f = con.execute('SELECT 1 FROM favoriten WHERE hash=?', (h,)).fetchone() is not None
    return t, f

def stand_fuer(con, ids):
    """Für mehrere Dateien: je Tag, wie viele davon ihn haben (für den Auswahl-Dialog), und wie viele Favoriten sind."""
    ids = [int(i) for i in ids][:20000]
    if not ids: return {'tags': {}, 'favoriten': 0, 'anzahl': 0}
    con.execute('CREATE TEMP TABLE IF NOT EXISTS _ids (id INTEGER PRIMARY KEY)'); con.execute('DELETE FROM _ids')
    con.executemany('INSERT OR IGNORE INTO _ids VALUES(?)', [(i,) for i in ids])
    t = {r[0]: r[1] for r in con.execute('''SELECT dt.tag_id, COUNT(DISTINCT d.id) FROM dateien d JOIN _ids USING(id)
                                            JOIN datei_tags dt ON dt.hash=d.hash GROUP BY dt.tag_id''')}
    f = con.execute('SELECT COUNT(*) FROM dateien d JOIN _ids USING(id) JOIN favoriten fv ON fv.hash=d.hash').fetchone()[0]
    return {'tags': t, 'favoriten': f, 'anzahl': len(set(ids))}

def ordner_tags(con, ordner_pfade):
    """Ordnernamen als Tags: jeder Name eines vorhandenen Ordners (z. B. „Bremen“) mit der Zahl der Dateien darin und darunter.
    Wird bei jedem Aufruf aus den Ordnern auf der Platte gebildet – neue, umbenannte und gelöschte Ordner stimmen also immer."""
    vorhanden = set(ordner_pfade)
    nfc = lambda s: unicodedata.normalize('NFC', s)   # gleiche Namen in verschiedener Unicode-Schreibweise zusammenfassen
    zaehl = {}
    for p in vorhanden:
        for teil in p.split('\\'): zaehl.setdefault(nfc(teil), 0)
    for ordner, n in con.execute('SELECT ordner, COUNT(*) FROM dateien GROUP BY ordner'):
        if ordner not in vorhanden: continue
        for teil in {nfc(t) for t in ordner.split('\\')}: zaehl[teil] = zaehl.get(teil, 0) + n
    return sorted(({'name': k, 'anzahl': v} for k, v in zaehl.items() if ist_bezeichner(k)), key=lambda t: t['name'].lower())

# Nur Namen als Bezeichner: keine Ordner mit Datums-/Monatskennung vorne („2004“, „2010-07“, „2023-08 Urlaub“,
# „03.04.2014“, „11.2026“, „10.05.2016 Spielplatz“) und keine reinen Zahlen
_DATUM = re.compile(r'\s*((19|20)\d\d(?!\d)|\d{1,2}\.(\d{1,2}\.)?(19|20)\d\d(?!\d))')
def ist_bezeichner(n):
    n = (n or '').strip()
    return (bool(n) and not _DATUM.match(n) and not n.isdigit() and any(c.isalpha() for c in n) and len(n) <= 60
            and not re.fullmatch(r'(?i)ohne[ _-]*datum', n))   # Platzhalter für fehlendes Datum ist kein Begriff

def _namen(ordner):
    """Sprechende Ordnernamen eines Pfads (ohne Jahr/Monat/Datum), in Kleinschreibung → Anzeige."""
    erg = {}
    for teil in (ordner or '').split('\\'):
        teil = ' '.join(unicodedata.normalize('NFC', teil).split())
        if ist_bezeichner(teil): erg.setdefault(teil.lower(), teil)
    return erg

def ordner_wechsel(con, h, alt_ordner, neu_ordner):
    """Datei (Inhalt h) wurde von alt_ordner nach neu_ordner verschoben: Tags mit dem Namen eines verlassenen Ordners
    entfernen – auch von Hand vergebene – und die Namen des neuen Ordners sofort als Ordner-Tag eintragen.
    Vom Nutzer gelöschte Ordner-Tags (ordner_tag_aus) werden nicht wieder angelegt. Aufruf innerhalb einer Transaktion."""
    if not h: return
    alt, neu = _namen(alt_ordner), _namen(neu_ordner)
    if not alt and not neu: return
    # Klein schreiben in Python (SQLite-lower() kennt keine Umlaute)
    ids = {unicodedata.normalize('NFC', ' '.join(r[1].split())).lower(): r[0] for r in con.execute('SELECT id, name FROM tags')}
    for k in alt:
        if k not in neu and k in ids:
            con.execute('DELETE FROM datei_tags WHERE hash=? AND tag_id=?', (h, ids[k]))
    gesperrt = {r[0] for r in con.execute('SELECT name FROM ordner_tag_aus')}
    for klein, name in neu.items():
        if klein in gesperrt: continue
        if klein not in ids:
            ids[klein] = con.execute('INSERT INTO tags(name, farbe, auto) VALUES(?,?,1)', (name, FARBEN[len(ids) % len(FARBEN)])).lastrowid
        con.execute("INSERT OR IGNORE INTO datei_tags(hash, tag_id, quelle) VALUES(?,?,'ordner')", (h, ids[klein]))

# ---------- Ordnernamen als echte Tags ----------
# Jede Datei bekommt die sprechenden Namen aller Ordner ihres Pfads als Tag (Fahrzeuge\Autos\Alfa Spider → 3 Tags).
# Diese Zuordnungen sind als quelle='ordner' markiert und folgen dem Ordner: wird eine Datei verschoben, wechseln sie mit.
# Von Hand vergebene Tags (quelle NULL) bleiben immer. Ein Tag, der nur für Ordner angelegt wurde (tags.auto=1),
# verschwindet wieder, wenn kein Bild mehr in so einem Ordner liegt.
_abgleich_sperre = __import__('threading').Lock()

def ordner_tags_abgleichen(con=None):
    """Ordner-Tags aller Dateien auf den aktuellen Stand bringen. Liefert (hinzugefügt, entfernt)."""
    eigene = con is None
    if eigene: con = db.verbinden()
    try:
        with _abgleich_sperre:
            nfc = lambda s: unicodedata.normalize('NFC', s)
            gesperrt = {r[0] for r in con.execute('SELECT name FROM ordner_tag_aus')}   # vom Nutzer gelöschte Ordner-Tags
            namen_je_ordner = {}
            soll = set()                       # (hash, name in Kleinschreibung)
            anzeige = {}                       # Kleinschreibung → Name wie im Ordner
            for ordner, h in con.execute('SELECT ordner, hash FROM dateien WHERE hash IS NOT NULL'):
                namen = namen_je_ordner.get(ordner)
                if namen is None:
                    namen = set()
                    for teil in ordner.split('\\') if ordner else []:
                        teil = ' '.join(nfc(teil).split())
                        if ist_bezeichner(teil) and teil.lower() not in gesperrt:
                            namen.add(teil.lower()); anzeige.setdefault(teil.lower(), teil)
                    namen_je_ordner[ordner] = namen
                for n in namen: soll.add((h, n))
            with con:
                ids = {r['name'].lower(): r['id'] for r in con.execute('SELECT id, name FROM tags')}
                n_tags = len(ids)
                for klein, name in anzeige.items():
                    if klein not in ids:       # neuer Ordnername: Tag anlegen (automatisch, Farbe reihum)
                        ids[klein] = con.execute('INSERT INTO tags(name, farbe, auto) VALUES(?,?,1)',
                                                 (name, FARBEN[n_tags % len(FARBEN)])).lastrowid
                        n_tags += 1
                soll_ids = {(h, ids[n]) for h, n in soll}
                alle = con.execute('SELECT hash, tag_id, quelle FROM datei_tags').fetchall()
                ist = {(r[0], r[1]) for r in alle if r[2] == 'ordner'}
                weg = ist - soll_ids
                neu = soll_ids - {(r[0], r[1]) for r in alle}   # schon von Hand vergeben → bleibt wie es ist
                con.executemany("DELETE FROM datei_tags WHERE hash=? AND tag_id=? AND quelle='ordner'", list(weg))
                con.executemany("INSERT OR IGNORE INTO datei_tags(hash, tag_id, quelle) VALUES(?,?,'ordner')", list(neu))
                # nur für Ordner angelegte Tags ohne Bilder wieder entfernen
                con.execute('DELETE FROM tags WHERE auto=1 AND NOT EXISTS (SELECT 1 FROM datei_tags dt WHERE dt.tag_id=tags.id)')
            return len(neu), len(weg)
    finally:
        if eigene: con.close()

def dateien_mit(con, tag_ids, nur_favoriten=False, ordner_namen=()):
    """Album-Dateien, die ALLE angegebenen Tags haben (über alle Ordner hinweg), zeitlich sortiert.
    ordner_namen: zusätzlich muss jeder dieser Namen als Ordner im Pfad vorkommen (Ordner-Tags, mit Unterordnern)."""
    sql = 'SELECT id, name, typ, datum, ordner, hash, dauer FROM dateien d WHERE 1'
    par = []
    if tag_ids or nur_favoriten: sql += ' AND d.hash IS NOT NULL'
    for t in tag_ids:
        sql += ' AND EXISTS (SELECT 1 FROM datei_tags dt WHERE dt.hash=d.hash AND dt.tag_id=?)'; par.append(int(t))
    if nur_favoriten: sql += ' AND EXISTS (SELECT 1 FROM favoriten f WHERE f.hash=d.hash)'
    for o in ordner_namen:   # beide Unicode-Schreibweisen (z. B. „ü“ als ein oder zwei Zeichen)
        sql += " AND (instr('\\' || d.ordner || '\\', ?) > 0 OR instr('\\' || d.ordner || '\\', ?) > 0)"
        par += ['\\' + unicodedata.normalize('NFC', o) + '\\', '\\' + unicodedata.normalize('NFD', o) + '\\']
    return con.execute(sql + " ORDER BY datum IS NULL, datum DESC, name DESC LIMIT 20000", par).fetchall()

def favoriten_hashes(con):
    return {r[0] for r in con.execute('SELECT hash FROM favoriten')}

def uebertragen(con, alt, neu):
    """Inhalt einer Datei hat sich geändert (z. B. gedreht): Tags und Favorit vom alten auf den neuen Hash übertragen."""
    if not alt or not neu or alt == neu: return
    con.execute('INSERT OR IGNORE INTO datei_tags(hash, tag_id, quelle) SELECT ?, tag_id, quelle FROM datei_tags WHERE hash=?', (neu, alt))
    if con.execute('SELECT 1 FROM favoriten WHERE hash=?', (alt,)).fetchone():
        con.execute('INSERT OR IGNORE INTO favoriten VALUES(?)', (neu,))
