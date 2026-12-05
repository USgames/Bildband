"""Nur lesend: freie Suche, „An diesem Tag“ und die Sortierhilfe für den Import-Ordner."""
import datetime, re
from collections import Counter

MONATE = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember']
FELDER = 'id, name, typ, datum, ordner, hash, dauer'

def _like(s):
    return '%' + s.replace('|', '||').replace('%', '|%').replace('_', '|_') + '%'

def suchen(con, text, grenze=1500):
    """Jedes Wort muss passen: im Ordnerpfad, im Dateinamen, in einem Tag, als Jahr (z. B. 2019) oder Monatsname.
    Liefert passende Ordner (Pfad enthält alle Wörter) und Dateien."""
    woerter = [w for w in re.split(r'[\s\\/]+', (text or '').strip().lower()) if w][:8]
    if not woerter: return {'ordner': [], 'dateien': [], 'mehr': False}
    bed, par = [], []
    for w in woerter:
        teil = ["ordner LIKE ? ESCAPE '|'", "name LIKE ? ESCAPE '|'",
                "hash IN (SELECT dt.hash FROM datei_tags dt JOIN tags t ON t.id = dt.tag_id WHERE t.name LIKE ? ESCAPE '|')"]
        p = [_like(w)] * 3
        if re.fullmatch(r'(19|20)\d\d', w): teil.append('jahr=?'); p.append(int(w))
        mon = next((i + 1 for i, m in enumerate(MONATE) if len(w) >= 3 and m.startswith(w)), None)
        if mon: teil.append('monat=?'); p.append(mon)
        bed.append('(' + ' OR '.join(teil) + ')'); par += p
    zeilen = con.execute(f"SELECT {FELDER} FROM dateien WHERE {' AND '.join(bed)} ORDER BY datum IS NULL, datum DESC, name DESC LIMIT ?",
                         par + [grenze + 1]).fetchall()
    ordner = [r[0] for r in con.execute('SELECT DISTINCT ordner FROM dateien UNION SELECT rel FROM verzeichnisse')]
    passend = sorted((o for o in ordner if o and all(w in o.lower() for w in woerter)), key=lambda o: (o.count('\\'), o.lower()))[:40]
    return {'ordner': passend, 'dateien': zeilen[:grenze], 'mehr': len(zeilen) > grenze}

def an_diesem_tag(con, heute=None):
    """Aufnahmen vom selben Kalendertag in früheren Jahren (nur mit genauem Tag, nicht bloß „Monat aus dem Ordnernamen“)."""
    heute = heute or datetime.date.today()
    md = heute.strftime('%m-%d')
    return con.execute(f"""SELECT {FELDER} FROM dateien WHERE substr(datum, 6, 5)=? AND jahr < ?
                           AND NOT (substr(datum, 9, 2)='01' AND substr(datum, 12)='00:00:00')
                           ORDER BY datum DESC""", (md, heute.year)).fetchall()

def rueckblick(con, heute=None, spanne=366):
    """Je früherem Jahr genau eine Aufnahme, möglichst vom heutigen Kalendertag, sonst die zeitlich nächste aus demselben
    Jahr (Fotos vor Videos). Von „vor 1 Jahr“ bis zur ältesten Aufnahme; nur Jahre ganz ohne Aufnahme fehlen."""
    heute = heute or datetime.date.today()
    erstes = con.execute("SELECT MIN(jahr) FROM dateien WHERE jahr > 1900").fetchone()[0]
    if not erstes: return []
    ergebnis = []
    for jahr in range(heute.year - 1, erstes - 1, -1):
        try: ziel = heute.replace(year=jahr)
        except ValueError: ziel = heute.replace(year=jahr, day=28)   # 29. Februar
        von = max(ziel - datetime.timedelta(days=spanne), datetime.date(jahr, 1, 1))   # nicht ins Nachbarjahr greifen
        bis = min(ziel + datetime.timedelta(days=spanne + 1), datetime.date(jahr + 1, 1, 1))
        r = con.execute(f"""SELECT {FELDER} FROM dateien WHERE datum >= ? AND datum < ?
                            AND NOT (substr(datum, 9, 2)='01' AND substr(datum, 12)='00:00:00')
                            ORDER BY abs(julianday(substr(datum, 1, 10)) - julianday(?)), typ != 'bild', datum LIMIT 1""",
                        (von.isoformat(), bis.isoformat(), ziel.isoformat())).fetchone()
        if r: ergebnis.append(r)
    return ergebnis

def sortierhilfe(con, pfad, luecke_stunden=4):
    """Dateien direkt in `pfad` (z. B. „Import“) zu Ereignissen gruppieren: neue Gruppe, wenn zwischen zwei Aufnahmen
    mehr als `luecke_stunden` liegen. Je Gruppe Vorschläge für Ordner, in denen schon Bilder von denselben Tagen liegen."""
    zeilen = con.execute(f'SELECT {FELDER} FROM dateien WHERE ordner=? ORDER BY datum IS NULL, datum, name', (pfad,)).fetchall()
    gruppen, akt, letzte = [], None, None
    for r in zeilen:
        t = None
        if r['datum']:
            try: t = datetime.datetime.strptime(r['datum'], '%Y-%m-%d %H:%M:%S')
            except ValueError: t = None
        if t is None:
            if not gruppen or gruppen[-1]['von'] is not None: gruppen.append({'von': None, 'bis': None, 'dateien': []})
            gruppen[-1]['dateien'].append(r); continue
        if akt is None or letzte is None or (t - letzte).total_seconds() > luecke_stunden * 3600:
            akt = {'von': r['datum'], 'bis': r['datum'], 'dateien': []}; gruppen.append(akt)
        akt['dateien'].append(r); akt['bis'] = r['datum']; letzte = t
    # Vorschläge: welche anderen Ordner haben Aufnahmen von denselben Tagen? (Import-Ordner selbst und Archiv zählen nicht)
    nach_tag = {}
    for r in con.execute("SELECT substr(datum, 1, 10) tag, ordner FROM dateien WHERE datum IS NOT NULL AND ordner != ? AND ordner NOT LIKE ? ESCAPE '|'",
                         (pfad, pfad.replace('|', '||').replace('%', '|%').replace('_', '|_') + '\\%')):
        nach_tag.setdefault(r['tag'], Counter())[r['ordner']] += 1
    for g in gruppen:
        if g['von'] is None: g['vorschlaege'] = []; continue
        c = Counter()
        for tag in {r['datum'][:10] for r in g['dateien']}: c.update(nach_tag.get(tag, {}))
        g['vorschlaege'] = [{'ordner': o, 'anzahl': n} for o, n in c.most_common(3)]
    return gruppen
