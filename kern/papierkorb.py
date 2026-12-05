"""Papierkorb – die einzige Stelle, an der Bildband im Album etwas verändert.
Dateien werden nur verschoben (nach _Archiv\\Papierkorb und zurück). Endgültig gelöscht wird nur über leeren(),
auf ausdrücklichen Klick mit Rückfrage und nur innerhalb von _Archiv\\Papierkorb."""
import os, json, time
from . import db, vorschau

ORDNER = os.path.join('_Archiv', 'Papierkorb')

def _im_album(album, rel):
    p = os.path.normpath(os.path.join(album, rel))
    if not p.startswith(os.path.normpath(album) + os.sep): raise ValueError('Pfad außerhalb des Albums')
    return p

def _freier_name(pfad):
    """Gibt es das Ziel schon, wird „ (2)“, „ (3)“ … angehängt – überschrieben wird nie etwas."""
    if not os.path.exists(pfad): return pfad
    stamm, ext = os.path.splitext(pfad); i = 2
    while os.path.exists(f'{stamm} ({i}){ext}'): i += 1
    return f'{stamm} ({i}){ext}'

def leere_ordner_entfernen(con, album, ordner_rels):
    """Ordner, die nach dem Verschieben oder Löschen von Dateien ganz leer sind (keine Datei, kein Unterordner, auch keine
    versteckte), werden entfernt – dabei geht nichts verloren. Leer gewordene übergeordnete Ordner ebenso; _Archiv bleibt."""
    weg = []
    for rel in sorted({o for o in ordner_rels if o}, key=len, reverse=True):
        while rel and rel.split(os.sep)[0].lower() != '_archiv':
            try:
                p = _im_album(album, rel)
                if not os.path.isdir(p) or os.listdir(p): break
                os.rmdir(p)                                   # rmdir geht nur bei wirklich leeren Ordnern
            except (OSError, ValueError):
                break
            weg.append(rel); rel = os.path.dirname(rel)
    if weg:
        with con:
            con.executemany('DELETE FROM verzeichnisse WHERE rel=?', [(w,) for w in weg])
            db.geaendert(con)
    return weg

def loeschen(con, album, ids):
    """Verschiebt die Dateien (per ID) in den Papierkorb und nimmt sie aus dem Index. Leer gewordene Ordner werden entfernt."""
    erg = {'ok': 0, 'fehler': [], 'pids': []}
    quellordner = set()
    for did in ids:
        r = con.execute('SELECT * FROM dateien WHERE id=?', (int(did),)).fetchone()
        if not r: erg['fehler'].append(f'Datei {did} ist nicht (mehr) im Index.'); continue
        try:
            quelle = _im_album(album, r['rel'])
            if not os.path.isfile(quelle): raise FileNotFoundError('Datei ist nicht mehr vorhanden')
            ziel = _freier_name(_im_album(album, os.path.join(ORDNER, r['rel'])))
            os.makedirs(os.path.dirname(ziel), exist_ok=True)
            os.rename(quelle, ziel)                       # gleiches Laufwerk: nur Verschieben, nichts geht verloren
        except (OSError, ValueError) as e:
            erg['fehler'].append(f"{r['name']}: {e}"); continue
        with con:
            cur = con.execute('''INSERT INTO papierkorb(datei_id, hash, rel_alt, rel_neu, name, typ, groesse, zeile, geloescht_am)
                           VALUES(?,?,?,?,?,?,?,?,?)''',
                        (r['id'], r['hash'], r['rel'], os.path.relpath(ziel, album), r['name'], r['typ'], r['groesse'],
                         json.dumps(dict(r), ensure_ascii=False), time.strftime('%Y-%m-%d %H:%M:%S')))
            con.execute('DELETE FROM dateien WHERE id=?', (r['id'],))
            db.merke_hoechste_id(con, r['id'])
            db.geaendert(con)
        vorschau.cache_entfernen(r['id'])
        erg['ok'] += 1; erg['pids'].append(cur.lastrowid); quellordner.add(r['ordner'])
    erg['entfernt'] = leere_ordner_entfernen(con, album, quellordner)
    return erg

def _typ(name):
    from .index import VIDEO
    return 'video' if os.path.splitext(name)[1].lower() in VIDEO else 'bild'

def loeschen_archiv(con, album, wids, nur_mit_album=False):
    """Kopien aus _Archiv\\Duplikate (Tabelle 'weitere', per Zeilennummer) in den Papierkorb verschieben.
    nur_mit_album: nur, wenn derselbe Inhalt (Hash) als Datei im Album liegt und dort auch wirklich vorhanden ist."""
    erg = {'ok': 0, 'fehler': [], 'pids': []}
    for wid in wids:
        r = con.execute('SELECT rowid, * FROM weitere WHERE rowid=?', (int(wid),)).fetchone()
        if not r: erg['fehler'].append(f'Archiv-Kopie {wid} ist nicht (mehr) bekannt.'); continue
        if nur_mit_album:
            treffer = [a['rel'] for a in con.execute('SELECT rel FROM dateien WHERE hash=?', (r['hash'],))] if r['hash'] else []
            if not any(os.path.isfile(_im_album(album, rel)) for rel in treffer):
                erg['fehler'].append(f"{r['name']}: keine Kopie im Album gefunden – Archiv-Kopie bleibt"); continue
        try:
            quelle = _im_album(album, r['rel'])
            if not os.path.isfile(quelle): raise FileNotFoundError('Datei ist nicht mehr vorhanden')
            ziel = _freier_name(_im_album(album, os.path.join(ORDNER, r['rel'])))
            os.makedirs(os.path.dirname(ziel), exist_ok=True)
            os.rename(quelle, ziel)
        except (OSError, ValueError) as e:
            erg['fehler'].append(f"{r['name']}: {e}"); continue
        zeile = {k: r[k] for k in ('rel', 'name', 'groesse', 'mtime', 'hash')}
        with con:
            cur = con.execute('''INSERT INTO papierkorb(datei_id, hash, rel_alt, rel_neu, name, typ, groesse, zeile, geloescht_am)
                                 VALUES(NULL,?,?,?,?,?,?,?,?)''',
                              (r['hash'], r['rel'], os.path.relpath(ziel, album), r['name'], _typ(r['name']), r['groesse'],
                               json.dumps({'weitere': zeile}, ensure_ascii=False), time.strftime('%Y-%m-%d %H:%M:%S')))
            con.execute('DELETE FROM weitere WHERE rowid=?', (r['rowid'],))
        erg['ok'] += 1; erg['pids'].append(cur.lastrowid)
    return erg

def wiederherstellen(con, album, pids):
    """Holt Dateien aus dem Papierkorb an ihren alten Ort zurück (bei Namensgleichheit mit „ (2)“)."""
    erg = {'ok': 0, 'fehler': []}
    spalten = [r['name'] for r in con.execute('PRAGMA table_info(dateien)')]
    for pid in pids:
        p = con.execute('SELECT * FROM papierkorb WHERE id=?', (int(pid),)).fetchone()
        if not p: erg['fehler'].append(f'Eintrag {pid} ist nicht im Papierkorb.'); continue
        if p['typ'] == 'ordner':
            from .ordner import wiederherstellen_ordner
            try:
                wiederherstellen_ordner(con, album, p, spalten); erg['ok'] += 1
            except (OSError, ValueError) as e:
                if isinstance(e, FileNotFoundError):
                    with con: con.execute('DELETE FROM papierkorb WHERE id=?', (p['id'],))
                erg['fehler'].append(f"Ordner {p['name']}: {e}")
            continue
        try:
            quelle = _im_album(album, p['rel_neu'])
            if not os.path.isfile(quelle):
                with con: con.execute('DELETE FROM papierkorb WHERE id=?', (p['id'],))
                raise FileNotFoundError('liegt nicht mehr im Papierkorb (vielleicht schon endgültig gelöscht)')
            ziel = _freier_name(_im_album(album, p['rel_alt']))
            os.makedirs(os.path.dirname(ziel), exist_ok=True)
            os.rename(quelle, ziel)
        except (OSError, ValueError) as e:
            erg['fehler'].append(f"{p['name']}: {e}"); continue
        z = json.loads(p['zeile'] or '{}')
        rel = os.path.relpath(ziel, album)
        if 'weitere' in z:   # Archiv-Kopie: zurück in die Liste der weiteren Speicherorte
            w = z['weitere']; w['rel'] = rel; w['name'] = os.path.basename(rel)
            with con:
                con.execute('INSERT OR REPLACE INTO weitere(rel, name, groesse, mtime, hash) VALUES(?,?,?,?,?)',
                            (w['rel'], w['name'], w.get('groesse'), w.get('mtime'), w.get('hash')))
                con.execute('DELETE FROM papierkorb WHERE id=?', (p['id'],))
            vorschau.cache_entfernen(p['id'], arten=('papierkorb',))
            erg['ok'] += 1; continue
        z.update(rel=rel, name=os.path.basename(rel), ordner=os.path.dirname(rel))
        if con.execute('SELECT 1 FROM dateien WHERE id=?', (z.get('id'),)).fetchone(): z.pop('id', None)   # ID inzwischen vergeben
        werte = {k: z[k] for k in spalten if k in z}
        with con:
            con.execute(f"INSERT OR REPLACE INTO dateien({','.join(werte)}) VALUES({','.join('?' * len(werte))})", list(werte.values()))
            teile = z['ordner'].split(os.sep) if z['ordner'] else []   # ein leer entfernter Ordner ist jetzt wieder da
            con.executemany('INSERT OR IGNORE INTO verzeichnisse VALUES(?)', [(os.sep.join(teile[:i]),) for i in range(1, len(teile) + 1)])
            con.execute('DELETE FROM papierkorb WHERE id=?', (p['id'],))
            db.geaendert(con)
        vorschau.cache_entfernen(p['id'], arten=('papierkorb',))
        erg['ok'] += 1
    return erg

def liste(con, album):
    """Inhalt des Papierkorbs, neueste zuerst. Einträge, deren Datei im Explorer endgültig gelöscht wurde, fallen heraus."""
    aus, weg = [], []
    for p in con.execute('SELECT id, name, typ, groesse, rel_alt, rel_neu, geloescht_am, zeile FROM papierkorb ORDER BY geloescht_am DESC, id DESC'):
        try:
            q = _im_album(album, p['rel_neu'])
            da = os.path.isdir(q) if p['typ'] == 'ordner' else os.path.isfile(q)
        except ValueError: da = False
        if not da: weg.append(p['id']); continue
        e = {'id': p['id'], 'n': p['name'], 't': p['typ'], 'g': p['groesse'], 'o': os.path.dirname(p['rel_alt']), 'am': p['geloescht_am']}
        if p['typ'] == 'ordner': e['anzahl'] = len(json.loads(p['zeile'] or '{}').get('dateien', []))
        aus.append(e)
    if weg:
        with con:
            con.executemany('DELETE FROM papierkorb WHERE id=?', [(i,) for i in weg])
        for i in weg: vorschau.cache_entfernen(i, arten=('papierkorb',))
    return aus

def leeren(con, album, pids):
    """Papierkorb leeren: die angegebenen Einträge ENDGÜLTIG löschen (nur auf ausdrücklichen Klick mit doppelter Rückfrage).
    Gelöscht wird ausschließlich, was in der Tabelle papierkorb steht und innerhalb von _Archiv\\Papierkorb liegt."""
    import shutil
    korb = os.path.normpath(os.path.join(album, ORDNER))
    erg = {'ok': 0, 'fehler': [], 'bytes': 0}
    for pid in pids:
        p = con.execute('SELECT * FROM papierkorb WHERE id=?', (int(pid),)).fetchone()
        if not p: continue
        try:
            q = _im_album(album, p['rel_neu'])
            if not q.startswith(korb + os.sep): raise ValueError('liegt nicht im Papierkorb')   # nie etwas außerhalb
            if p['typ'] == 'ordner':
                if os.path.isdir(q): shutil.rmtree(q)
            elif os.path.isfile(q):
                os.remove(q)
        except (OSError, ValueError) as e:
            erg['fehler'].append(f"{p['name']}: {e}"); continue
        with con: con.execute('DELETE FROM papierkorb WHERE id=?', (p['id'],))
        vorschau.cache_entfernen(p['id'], arten=('papierkorb',))
        erg['ok'] += 1; erg['bytes'] += p['groesse'] or 0
    for root, ds, fs in os.walk(korb, topdown=False):   # leere Ordner im Papierkorb aufräumen
        if root != korb and not os.listdir(root):
            try: os.rmdir(root)
            except OSError: pass
    return erg

def pfad(con, album, pid):
    p = con.execute('SELECT rel_neu, typ, name FROM papierkorb WHERE id=?', (pid,)).fetchone()
    if not p or p['typ'] == 'ordner': return None, None
    q = _im_album(album, p['rel_neu'])
    return (q if os.path.isfile(q) else None), p
