"""Datenbank (SQLite) und Einstellungen für Bildband. Liegen in daten/ (für Tests per BILDBAND_DATEN umlenkbar)."""
import os, json, time, sqlite3

PROJEKT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATEN = os.environ.get('BILDBAND_DATEN') or os.path.join(PROJEKT, 'daten')
DB_PFAD = os.path.join(DATEN, 'bildband.db')
EINSTELLUNGEN = os.path.join(DATEN, 'einstellungen.json')

SCHEMA = """
CREATE TABLE IF NOT EXISTS dateien (
    id INTEGER PRIMARY KEY,
    rel TEXT UNIQUE NOT NULL,          -- Pfad relativ zum Album
    ordner TEXT NOT NULL,              -- relativer Ordner ('' = Wurzel)
    name TEXT NOT NULL,
    typ TEXT NOT NULL,                 -- 'bild' oder 'video'
    groesse INTEGER, mtime REAL,
    datum TEXT,                        -- 'JJJJ-MM-TT HH:MM:SS' oder NULL
    jahr INTEGER, monat INTEGER,
    kamera TEXT,
    gesehen INTEGER DEFAULT 1,         -- Markierung beim Neu-Index
    hash TEXT                          -- SHA-256 des Inhalts (Identität der Datei, umzugsfest)
);
CREATE INDEX IF NOT EXISTS i_ordner ON dateien(ordner);
CREATE INDEX IF NOT EXISTS i_zeit ON dateien(jahr, monat);
-- Dateien aus _Archiv\\Duplikate: erscheinen nicht in den Ansichten, nur als weiterer Speicherort einer Dublette
CREATE TABLE IF NOT EXISTS weitere (
    rel TEXT PRIMARY KEY, name TEXT NOT NULL, groesse INTEGER, mtime REAL, hash TEXT
);
CREATE TABLE IF NOT EXISTS info (schluessel TEXT PRIMARY KEY, wert TEXT);
-- Tags (Schlagworte) und Favoriten hängen am Inhalt (hash), nicht am Pfad – umzugsfest
CREATE TABLE IF NOT EXISTS tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, farbe TEXT);
CREATE TABLE IF NOT EXISTS datei_tags (hash TEXT NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY (hash, tag_id));
CREATE INDEX IF NOT EXISTS i_datei_tags_tag ON datei_tags(tag_id);
CREATE TABLE IF NOT EXISTS favoriten (hash TEXT PRIMARY KEY);
-- Ordnernamen, deren Tag der Nutzer gelöscht hat: werden nicht wieder automatisch vergeben (Kleinschreibung)
CREATE TABLE IF NOT EXISTS ordner_tag_aus (name TEXT PRIMARY KEY);
-- alle Ordner des Albums, auch leere (z. B. frisch angelegte)
CREATE TABLE IF NOT EXISTS verzeichnisse (rel TEXT PRIMARY KEY);
-- Papierkorb: in _Archiv\\Papierkorb verschobene Dateien, mit allem, was zum Wiederherstellen nötig ist
CREATE TABLE IF NOT EXISTS papierkorb (
    id INTEGER PRIMARY KEY,
    datei_id INTEGER, hash TEXT,
    rel_alt TEXT NOT NULL,             -- ursprünglicher Pfad im Album
    rel_neu TEXT NOT NULL,             -- Pfad im Papierkorb
    name TEXT, typ TEXT, groesse INTEGER,
    zeile TEXT,                        -- vollständiger Eintrag aus 'dateien' (JSON)
    geloescht_am TEXT
);
-- Import-Eingang: geholte Bilder/Videos (in daten\\eingang), die noch nicht ins Album übernommen sind
CREATE TABLE IF NOT EXISTS eingang (
    id INTEGER PRIMARY KEY,
    datei TEXT NOT NULL,               -- Dateiname in daten\\eingang
    name TEXT NOT NULL,                -- ursprünglicher Name
    typ TEXT NOT NULL, groesse INTEGER,
    hash TEXT UNIQUE,
    datum TEXT, kamera TEXT,
    quelle TEXT,                       -- 'hochgeladen' oder 'iPhone'
    hinzugefuegt TEXT
);
-- GPS-Position je Datei für die Karte (lat/lon NULL = Datei hat keine Position; gelesen wird jede Datei nur einmal)
CREATE TABLE IF NOT EXISTS orte (id INTEGER PRIMARY KEY, lat REAL, lon REAL);
-- schon einmal vom iPhone geholte Dateien (Name|Größe), damit sie nicht erneut geholt werden
CREATE TABLE IF NOT EXISTS iphone_bekannt (schluessel TEXT PRIMARY KEY, am TEXT);
"""

def verbinden():
    os.makedirs(DATEN, exist_ok=True)
    con = sqlite3.connect(DB_PFAD, timeout=30)
    con.row_factory = sqlite3.Row
    con.execute('PRAGMA journal_mode=WAL')
    con.executescript(SCHEMA)
    spalten = {r['name'] for r in con.execute('PRAGMA table_info(dateien)')}
    if 'hash' not in spalten:                       # ältere Datenbank aus M1
        con.execute('ALTER TABLE dateien ADD COLUMN hash TEXT')
    if 'dauer' not in spalten:                      # Videolänge in Sekunden (ab M3)
        con.execute('ALTER TABLE dateien ADD COLUMN dauer REAL')
    if 'hash_alt' not in spalten:                   # bisheriger Hash, wenn sich der Inhalt geändert hat (ab M4)
        con.execute('ALTER TABLE dateien ADD COLUMN hash_alt TEXT')
    spalten_ib = {r['name'] for r in con.execute('PRAGMA table_info(iphone_bekannt)')}
    for sp in ('hash', 'ordner', 'name', 'groesse', 'geloescht_am'):   # ab M5: zum sicheren Löschen auf dem iPhone
        if sp not in spalten_ib: con.execute(f'ALTER TABLE iphone_bekannt ADD COLUMN {sp}')
    # Ordnernamen als Tags: quelle='ordner' = automatisch über den Ordner (folgt der Datei), NULL = von Hand; tags.auto=1 = nur für Ordner angelegt
    if 'quelle' not in {r['name'] for r in con.execute('PRAGMA table_info(datei_tags)')}:
        con.execute('ALTER TABLE datei_tags ADD COLUMN quelle TEXT')
    if 'auto' not in {r['name'] for r in con.execute('PRAGMA table_info(tags)')}:
        con.execute('ALTER TABLE tags ADD COLUMN auto INTEGER DEFAULT 0')
    con.execute('CREATE INDEX IF NOT EXISTS i_hash ON dateien(hash)')
    con.execute('CREATE INDEX IF NOT EXISTS i_weitere_hash ON weitere(hash)')
    return con

def geaendert(con):
    """Merkt sich, dass sich der Bestand geändert hat (Ordnerbaum wird dann neu berechnet)."""
    con.execute("INSERT OR REPLACE INTO info VALUES('index_zeit', ?)", (f'{time.time():.3f}',))

def merke_hoechste_id(con, did):
    """IDs gelöschter Dateien nicht neu vergeben (sonst zeigte der Browser-Cache alte Vorschaubilder)."""
    alt = con.execute("SELECT wert FROM info WHERE schluessel='hoechste_id'").fetchone()
    if did > int(alt[0] if alt else 0):
        con.execute("INSERT OR REPLACE INTO info VALUES('hoechste_id', ?)", (str(did),))

def naechste_id(con):
    """Erste freie ID, die noch nie vergeben war."""
    m = con.execute('SELECT MAX(id) FROM dateien').fetchone()[0] or 0
    h = con.execute("SELECT wert FROM info WHERE schluessel='hoechste_id'").fetchone()
    return max(m, int(h[0]) if h else 0) + 1

def einstellungen():
    try:
        with open(EINSTELLUNGEN, encoding='utf-8') as f: return json.load(f)
    except (OSError, ValueError):
        return {}

def einstellung_speichern(**werte):
    e = einstellungen(); e.update(werte)
    os.makedirs(DATEN, exist_ok=True)
    with open(EINSTELLUNGEN, 'w', encoding='utf-8') as f: json.dump(e, f, ensure_ascii=False, indent=2)
