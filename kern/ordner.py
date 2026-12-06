"""Ordner im Album anlegen, umbenennen/verschieben und (in den Papierkorb) löschen.
Nur auf ausdrücklichen Klick des Nutzers; überschrieben wird nie etwas, endgültig gelöscht auch nicht."""
import os, re, json, time
from . import db, vorschau, tags
from .papierkorb import ORDNER as PAPIERKORB, _im_album, _freier_name, leere_ordner_entfernen

VERBOTEN = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
GESCHUETZT = {'_archiv'}          # oberste Ordner, die Bildband nicht verändert

class OrdnerFehler(Exception):
    pass

def _name_pruefen(name):
    name = (name or '').strip()
    if not name: raise OrdnerFehler('Bitte einen Namen angeben.')
    if VERBOTEN.search(name): raise OrdnerFehler('Der Name darf keines dieser Zeichen enthalten: < > : " / \\ | ? *')
    if name in ('.', '..') or name.startswith('.') or name.endswith('.'): raise OrdnerFehler('Der Name darf nicht mit einem Punkt beginnen oder enden.')
    if len(name) > 120: raise OrdnerFehler('Der Name ist zu lang.')
    return name

def _rel_pruefen(rel, leer_ok=False):
    rel = (rel or '').strip('\\')
    if not rel:
        if leer_ok: return ''
        raise OrdnerFehler('Das Album selbst kann nicht verändert werden.')
    teile = rel.split('\\')
    if teile[0].lower() in GESCHUETZT: raise OrdnerFehler('Das Archiv wird von Bildband nicht verändert.')
    if any(t in ('', '.', '..') for t in teile): raise OrdnerFehler('Ungültiger Ordner.')
    return rel

def _unter(con, rel):
    """Dateien und Ordner im Teilbaum rel (inkl. rel selbst)."""
    muster = rel.replace('|', '||').replace('%', '|%').replace('_', '|_') + '\\%'
    dateien = [dict(r) for r in con.execute("SELECT * FROM dateien WHERE ordner=? OR ordner LIKE ? ESCAPE '|'", (rel, muster))]
    verz = [r[0] for r in con.execute("SELECT rel FROM verzeichnisse WHERE rel=? OR rel LIKE ? ESCAPE '|'", (rel, muster))]
    return dateien, verz

def _umschreiben(pfad, alt, neu):
    """Pfad aus dem Teilbaum alt in den Teilbaum neu übertragen."""
    return neu if pfad == alt else neu + pfad[len(alt):]

def anlegen(con, album, eltern, name):
    eltern = _rel_pruefen(eltern, leer_ok=True); name = _name_pruefen(name)
    if not eltern and name.lower() in GESCHUETZT: raise OrdnerFehler('Dieser Name ist für das Archiv reserviert.')
    if not os.path.isdir(_im_album(album, eltern) if eltern else album): raise OrdnerFehler('Der übergeordnete Ordner existiert nicht.')
    rel = os.path.join(eltern, name) if eltern else name
    ziel = _im_album(album, rel)
    if os.path.exists(ziel): raise OrdnerFehler(f'„{name}“ gibt es dort schon.')
    os.mkdir(ziel)
    with con:
        con.execute('INSERT OR IGNORE INTO verzeichnisse VALUES(?)', (rel,))
        db.geaendert(con)
    return rel

def verschieben(con, album, alt, ziel_eltern, neuer_name=None):
    """Umbenennen (neuer_name) und/oder in einen anderen Ordner verschieben. IDs und Fingerabdrücke bleiben."""
    alt = _rel_pruefen(alt); ziel_eltern = _rel_pruefen(ziel_eltern, leer_ok=True)
    name = _name_pruefen(neuer_name) if neuer_name else os.path.basename(alt)
    neu = os.path.join(ziel_eltern, name) if ziel_eltern else name
    if not ziel_eltern and name.lower() in GESCHUETZT: raise OrdnerFehler('Dieser Name ist für das Archiv reserviert.')
    if neu == alt: return alt
    if neu.lower().startswith(alt.lower() + '\\'): raise OrdnerFehler('Ein Ordner kann nicht in sich selbst verschoben werden.')
    quelle, ziel = _im_album(album, alt), _im_album(album, neu)
    if not os.path.isdir(quelle): raise OrdnerFehler('Der Ordner existiert nicht mehr.')
    if not os.path.isdir(os.path.dirname(ziel)): raise OrdnerFehler('Der Zielordner existiert nicht.')
    if os.path.exists(ziel) and os.path.normcase(ziel) != os.path.normcase(quelle):
        raise OrdnerFehler(f'Im Ziel gibt es schon einen Ordner „{name}“.')
    os.rename(quelle, ziel)
    dateien, verz = _unter(con, alt)
    with con:
        for d in dateien:
            con.execute('UPDATE dateien SET rel=?, ordner=? WHERE id=?',
                        (_umschreiben(d['rel'], alt, neu), _umschreiben(d['ordner'], alt, neu), d['id']))
            tags.ordner_wechsel(con, d['hash'], d['ordner'], _umschreiben(d['ordner'], alt, neu))
        for v in verz:
            con.execute('UPDATE OR IGNORE verzeichnisse SET rel=? WHERE rel=?', (_umschreiben(v, alt, neu), v))
        con.execute('INSERT OR IGNORE INTO verzeichnisse VALUES(?)', (neu,))
        db.geaendert(con)
    return neu

def dateien_verschieben(con, album, ids, ziel):
    """Einzelne Dateien in einen anderen Ordner des Albums verschieben (z. B. aus „Import“ einsortieren).
    ID, Fingerabdruck, Tags und Favorit bleiben; bei gleichem Namen wird „ (2)“ angehängt."""
    ziel = _rel_pruefen(ziel, leer_ok=True)
    if not os.path.isdir(_im_album(album, ziel) if ziel else album): raise OrdnerFehler('Der Zielordner existiert nicht.')
    erg = {'ok': 0, 'fehler': []}; quellordner = set()
    for did in ids:
        r = con.execute('SELECT id, rel, ordner, name, hash FROM dateien WHERE id=?', (int(did),)).fetchone()
        if not r: continue
        if r['ordner'] == ziel: continue
        try:
            quelle = _im_album(album, r['rel'])
            if not os.path.isfile(quelle): raise FileNotFoundError('Datei ist nicht mehr vorhanden')
            neu = _freier_name(_im_album(album, os.path.join(ziel, r['name']) if ziel else r['name']))
            os.rename(quelle, neu)
        except (OSError, ValueError) as e:
            erg['fehler'].append(f"{r['name']}: {e}"); continue
        rel = os.path.relpath(neu, album)
        with con:
            con.execute('UPDATE dateien SET rel=?, ordner=?, name=? WHERE id=?', (rel, ziel, os.path.basename(rel), r['id']))
            tags.ordner_wechsel(con, r['hash'], r['ordner'], ziel)   # Tag des alten Ordners weg, Tag des neuen Ordners dazu
            db.geaendert(con)
        erg['ok'] += 1; quellordner.add(r['ordner'])
    erg['entfernt'] = leere_ordner_entfernen(con, album, quellordner)   # leer gewordene Ordner (nie das Ziel – das ist ja nicht leer)
    return erg

def dateien_kopieren(con, album, ids, ziel):
    """Einzelne Dateien als Kopie in einen anderen Ordner des Albums legen. Das Original bleibt, wo es ist.
    Die Kopie wird gegen den Fingerabdruck geprüft und bekommt eine eigene ID; Tags und Favorit gelten für beide,
    weil sie am Inhalt hängen. Bei gleichem Namen wird „ (2)“ angehängt; überschrieben wird nie etwas."""
    import shutil
    from . import index
    ziel = _rel_pruefen(ziel, leer_ok=True)
    zielpfad = _im_album(album, ziel) if ziel else album
    if not os.path.isdir(zielpfad): raise OrdnerFehler('Der Zielordner existiert nicht.')
    zeilen = [r for r in (con.execute('SELECT * FROM dateien WHERE id=?', (int(i),)).fetchone() for i in ids) if r]
    noetig = sum(r['groesse'] or 0 for r in zeilen if r['ordner'] != ziel)
    frei = shutil.disk_usage(zielpfad).free
    if noetig + 200 * 1024 * 1024 > frei:
        gb = lambda b: f'{b / 1e9:.1f}'.replace('.', ',')
        raise OrdnerFehler(f'Nicht genug Platz: nötig {gb(noetig)} GB, frei {gb(frei)} GB.')
    erg = {'ok': 0, 'fehler': [], 'schon': 0, 'ids': []}
    nid = db.naechste_id(con)
    for r in zeilen:
        if r['ordner'] == ziel: erg['schon'] += 1; continue   # liegt schon dort
        teil = None
        try:
            quelle = _im_album(album, r['rel'])
            if not os.path.isfile(quelle): raise FileNotFoundError('Datei ist nicht mehr vorhanden')
            neu = _freier_name(_im_album(album, os.path.join(ziel, r['name']) if ziel else r['name']))
            teil = neu + '.teil'
            shutil.copy2(quelle, teil)   # Änderungszeit bleibt wie beim Original
            if r['hash'] and index.hash_datei(teil) != r['hash']: raise OSError('Kopie fehlerhaft (Prüfsumme stimmt nicht)')
            if not r['hash'] and os.path.getsize(teil) != os.path.getsize(quelle): raise OSError('Kopie unvollständig')
            os.replace(teil, neu); teil = None
        except (OSError, ValueError) as e:
            if teil and os.path.exists(teil):
                try: os.remove(teil)
                except OSError: pass
            erg['fehler'].append(f"{r['name']}: {e}"); continue
        rel = os.path.relpath(neu, album); st = os.stat(neu)
        werte = dict(r); werte.update(id=nid, rel=rel, ordner=ziel, name=os.path.basename(rel), groesse=st.st_size, mtime=st.st_mtime)
        with con:
            con.execute(f"INSERT INTO dateien({','.join(werte)}) VALUES({','.join('?' * len(werte))})", list(werte.values()))
            db.geaendert(con)
        erg['ids'].append(nid); nid += 1; erg['ok'] += 1
    return erg

def loeschen(con, album, rel):
    """Den ganzen Ordner (mit allem darin) in den Papierkorb verschieben – als Ganzes wiederherstellbar."""
    rel = _rel_pruefen(rel)
    quelle = _im_album(album, rel)
    if not os.path.isdir(quelle): raise OrdnerFehler('Der Ordner existiert nicht mehr.')
    ziel = _freier_name(_im_album(album, os.path.join(PAPIERKORB, rel)))
    os.makedirs(os.path.dirname(ziel), exist_ok=True)
    os.rename(quelle, ziel)
    dateien, verz = _unter(con, rel)
    with con:
        con.execute('''INSERT INTO papierkorb(datei_id, hash, rel_alt, rel_neu, name, typ, groesse, zeile, geloescht_am)
                       VALUES(NULL, NULL, ?, ?, ?, 'ordner', ?, ?, ?)''',
                    (rel, os.path.relpath(ziel, album), os.path.basename(rel), sum(d['groesse'] or 0 for d in dateien),
                     json.dumps({'dateien': dateien, 'verzeichnisse': verz}, ensure_ascii=False), time.strftime('%Y-%m-%d %H:%M:%S')))
        con.executemany('DELETE FROM dateien WHERE id=?', [(d['id'],) for d in dateien])
        con.executemany('DELETE FROM verzeichnisse WHERE rel=?', [(v,) for v in verz])
        db.merke_hoechste_id(con, max((d['id'] for d in dateien), default=0))
        db.geaendert(con)
    for d in dateien: vorschau.cache_entfernen(d['id'])
    return len(dateien)

def wiederherstellen_ordner(con, album, p, spalten):
    """Gegenstück zu loeschen(): Ordner zurück an den alten Ort (bei Namensgleichheit mit „ (2)“)."""
    quelle = _im_album(album, p['rel_neu'])
    if not os.path.isdir(quelle): raise FileNotFoundError('liegt nicht mehr im Papierkorb (vielleicht schon endgültig gelöscht)')
    ziel = _freier_name(_im_album(album, p['rel_alt']))
    os.makedirs(os.path.dirname(ziel), exist_ok=True)
    os.rename(quelle, ziel)
    alt, neu = p['rel_alt'], os.path.relpath(ziel, album)
    inhalt = json.loads(p['zeile'] or '{}')
    with con:
        for z in inhalt.get('dateien', []):
            z['rel'] = _umschreiben(z['rel'], alt, neu); z['ordner'] = _umschreiben(z['ordner'], alt, neu)
            if con.execute('SELECT 1 FROM dateien WHERE id=?', (z.get('id'),)).fetchone(): z.pop('id', None)
            werte = {k: z[k] for k in spalten if k in z}
            con.execute(f"INSERT OR REPLACE INTO dateien({','.join(werte)}) VALUES({','.join('?' * len(werte))})", list(werte.values()))
        for v in inhalt.get('verzeichnisse', []) + [alt]:
            con.execute('INSERT OR IGNORE INTO verzeichnisse VALUES(?)', (_umschreiben(v, alt, neu),))
        con.execute('DELETE FROM papierkorb WHERE id=?', (p['id'],))
        db.geaendert(con)
