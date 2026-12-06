"""Bildband – privates Fotoalbum im Browser.

Start:   python bildband.py            (Port 8800, im Heimnetz erreichbar)
         python bildband.py --nur-pc   (nur auf diesem PC erreichbar)
         python bildband.py --browser  (zusätzlich den Browser öffnen, sobald Bildband bereit ist)
         python bildband.py --aus-nach 0   (nie automatisch beenden; Standard: nach 30 Minuten ohne Benutzung)
         python bildband.py --ohne-loeschen   (Löschen in den Papierkorb abschalten)
         python bildband.py --index    (Index aktualisieren und beenden)
         python bildband.py --album F:\\Album   (Album-Ordner ändern, z. B. nach Umzug; wird gemerkt)
         python bildband.py --startlink-einrichten / --startlink-entfernen   (Start-Link bildband://start in Windows)
"""
import os, sys, time, socket, argparse, threading, webbrowser
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kern import db, index, web, eingang, sicherung

ALBUM = r'E:\Album'
PROTOKOLL = r'Software\Classes\bildband'

def lokale_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('192.168.0.1', 9)); ip = s.getsockname()[0]; s.close()
        return ip
    except OSError:
        return None

def laeuft_schon(port):
    try:
        socket.create_connection(('127.0.0.1', port), timeout=1).close(); return True
    except OSError:
        return False

def startlink(einrichten):
    """Start-Link bildband://start nur für das eigene Windows-Benutzerkonto (HKCU, ohne Admin-Rechte)."""
    import winreg
    if einrichten:
        bat = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'Bildband starten.bat')
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, PROTOKOLL) as k:
            winreg.SetValueEx(k, '', 0, winreg.REG_SZ, 'URL:Bildband starten')
            winreg.SetValueEx(k, 'URL Protocol', 0, winreg.REG_SZ, '')
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, PROTOKOLL + r'\shell\open\command') as k:
            winreg.SetValueEx(k, '', 0, winreg.REG_SZ, f'"{bat}"')
        print('Start-Link eingerichtet: bildband://start')
    else:
        for teil in (r'\shell\open\command', r'\shell\open', r'\shell', ''):
            try: winreg.DeleteKey(winreg.HKEY_CURRENT_USER, PROTOKOLL + teil)
            except FileNotFoundError: pass
        print('Start-Link entfernt.')

def waechter(srv, minuten):
    """Beendet Bildband nach so vielen Minuten ohne Benutzung – nie, solange Index, Fingerabdrücke, Smartphone-Import,
    Sicherung oder Zurückspielen laufen. Die Wartezeit beginnt erst neu, wenn diese Arbeit fertig ist, damit das
    Ergebnis (z. B. der Sicherung) danach noch abgerufen werden kann."""
    while True:
        time.sleep(20)
        if index.zustand['laeuft'] or index.hash_zustand['laeuft'] or eingang.iphone_zustand['laeuft'] or sicherung.zustand['laeuft']:
            web.letzte_nutzung = time.time()
            continue
        if time.time() - web.letzte_nutzung > minuten * 60:
            print(f'{minuten} {"Minute" if minuten == 1 else "Minuten"} nicht benutzt – Bildband beendet sich.', flush=True)
            srv.shutdown(); return

def main():
    try: sys.stdout.reconfigure(encoding='utf-8')
    except Exception: pass
    ap = argparse.ArgumentParser(description='Bildband')
    ap.add_argument('--album', help='Album-Ordner festlegen (wird gespeichert, z. B. nach einem Umzug auf ein anderes Laufwerk)')
    ap.add_argument('--port', type=int, default=8800)
    ap.add_argument('--nur-pc', action='store_true', help='nur auf diesem PC erreichbar')
    ap.add_argument('--browser', action='store_true', help='Browser öffnen, sobald Bildband bereit ist')
    ap.add_argument('--aus-nach', type=int, default=30, metavar='MIN', help='nach so vielen Minuten ohne Benutzung beenden (0 = nie)')
    ap.add_argument('--ohne-loeschen', action='store_true', help='Löschen in den Papierkorb abschalten')
    ap.add_argument('--index', action='store_true', help='Index aktualisieren (inkl. Fingerabdrücke) und beenden')
    ap.add_argument('--startlink-einrichten', action='store_true', help='Start-Link bildband://start in Windows eintragen')
    ap.add_argument('--startlink-entfernen', action='store_true', help='Start-Link bildband://start wieder entfernen')
    a, _ = ap.parse_known_args()   # unbekannte Argumente (z. B. vom Start-Link) ignorieren
    if a.startlink_einrichten or a.startlink_entfernen:
        startlink(a.startlink_einrichten); return
    adresse = f'http://localhost:{a.port}'
    if laeuft_schon(a.port):
        print(f'Bildband läuft schon: {adresse}')
        if a.browser: webbrowser.open(adresse)
        return
    if a.album:
        a.album = os.path.abspath(a.album)
        if not os.path.isdir(a.album): sys.exit(f'Album nicht gefunden: {a.album}')
        db.einstellung_speichern(album=a.album)
    else:
        a.album = db.einstellungen().get('album') or ALBUM
    album_fehlt = not os.path.isdir(a.album)
    if album_fehlt and a.index: sys.exit(f'Album nicht gefunden: {a.album}')
    if a.index:
        index.aufbauen(a.album); print(index.zustand['schritt'])
        print(f"Fingerabdrücke: {index.hash_zustand['fertig']} berechnet"); return
    con = db.verbinden(); leer = con.execute('SELECT COUNT(*) FROM dateien').fetchone()[0] == 0; con.close()
    host = '127.0.0.1' if a.nur_pc else '0.0.0.0'
    srv = web.starten(a.album, host, a.port)
    web.Handler.loeschen_erlaubt = not a.ohne_loeschen
    # Beim Start den Index im Hintergrund aktualisieren (neue/geänderte Dateien), das Album bleibt unverändert.
    # Fehlt das Album (Platte defekt oder nicht angesteckt), startet Bildband trotzdem – ohne Index –, damit man
    # über „Sicherung“ eine Sicherung zurückspielen kann.
    if not album_fehlt: threading.Thread(target=index.aufbauen, args=(a.album,), daemon=True).start()
    if a.aus_nach > 0: threading.Thread(target=waechter, args=(srv, a.aus_nach), daemon=True).start()
    if album_fehlt:
        print(f'ACHTUNG: Album nicht gefunden: {a.album}')
        print('Ist die Platte angesteckt? Im Schadensfall in Bildband unter „Sicherung“ eine Sicherung zurückspielen.')
        print('Anderen Ort festlegen mit:  python bildband.py --album <Ordner>')
    print(f'Album: {a.album}')
    print(f'Bildband läuft:  {adresse}')
    ip = lokale_ip()
    if not a.nur_pc and ip: print(f'Am Handy (gleiches WLAN):  http://{ip}:{a.port}')
    if leer: print('Erster Start: Der Index wird aufgebaut, das dauert ein paar Minuten …')
    print()
    print('Solange dieses Fenster offen ist, läuft Bildband.')
    print('Beenden: dieses Fenster schließen, Strg+C drücken oder in Bildband auf ⏻ klicken.')
    if a.aus_nach > 0: print(f'Nach {a.aus_nach} {"Minute" if a.aus_nach == 1 else "Minuten"} ohne Benutzung beendet sich Bildband von selbst.')
    if a.browser: webbrowser.open(adresse)
    try: srv.serve_forever()
    except KeyboardInterrupt: pass
    print('Bildband ist beendet.')

if __name__ == '__main__':
    main()
