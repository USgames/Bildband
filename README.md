# Bildband

**Dein privates Fotoalbum im Browser – auf dem eigenen PC, ohne Cloud.**

Bildband ist ein kleiner Python-Server, der einen vorhandenen Bilder-Ordner auf deinem PC als schönes, schnelles Fotoalbum zeigt:
am PC im Browser und am Handy über das heimische WLAN. Deine Fotos bleiben, wo sie sind. Es gibt keine Anmeldung, kein Konto,
keine Cloud, keine Werbung und kein Tracking.

📖 Projektseite mit Bildern: **https://usgames.github.io/Bildband/**

![Ordneransicht](docs/bilder/ordner.png)

## Funktionen

- **Ordner und Zeitleiste:** Das Album zeigt deine Ordnerstruktur mit Titelbildern oder alle Aufnahmen nach Jahr und Monat (Datum aus EXIF, Dateiname oder Ordnername).
- **Vollbild:** Mit Pfeiltasten oder Wischen blättern. Das Bild ist ins Fenster eingepasst, ein Klick zeigt es in Originalgröße. Videos werden direkt abgespielt.
- **Video-Vorschau:** Fährst du mit der Maus über ein Video oder hältst es am Handy gedrückt, läuft ein Daumenkino.
- **Tags und Favoriten:**
  - Ein Bild kann beliebig viele Tags haben.
  - Viele Bilder lassen sich auf einmal taggen.
  - Nach Tags filterst du über alle Ordner hinweg, auch kombiniert, z. B. „Urlaub + Berge“.
  - Das ♥ markiert Favoriten.
- **Dubletten:** Gleiche Bilder erkennt Bildband am Inhalt (SHA-256), auch wenn sie anders heißen. Die Ansicht zeigt alle Speicherorte und räumt auf Wunsch auf.
- **Umzugsfest:** Tags und Favoriten hängen am Inhalt der Datei, nicht am Pfad. Verschiebst oder benennst du eine Datei im Explorer um, bleibt alles erhalten.
- **Papierkorb:** Löschen verschiebt nur in `_Archiv\Papierkorb` im Album-Ordner. Alles lässt sich wiederherstellen, und Bildband löscht nie endgültig.
- **Ordner verwalten:** Ordner lassen sich anlegen, umbenennen, verschieben und in den Papierkorb legen.
- **Import:**
  - Neue Bilder kommen per Hochladen (am iPhone über die Fotoauswahl), per Ziehen & Ablegen oder per USB vom iPhone (Windows).
  - Sie landen zuerst in einem Eingang: auswählen, taggen, dann ins Album, auch nach Datum vorsortiert.
  - Doppeltes erkennt Bildband und importiert es nicht zweimal.
- **Handy:** Die Oberfläche ist für kleine Bildschirme gebaut, mit großen Tippflächen und dunklem Design.

| Tags kombinieren | Tags für viele Bilder | Am Handy |
|---|---|---|
| ![Tags](docs/bilder/tags.png) | ![Tag-Dialog](docs/bilder/tag-dialog.jpg) | ![Handy](docs/bilder/handy.jpg) |

*Die Bilder in den Screenshots sind gezeichnete Testbilder.*

## Voraussetzungen

- **Windows 10/11.** Entwickelt und getestet unter Windows 11. Start-Link und iPhone-Abruf per USB gibt es nur unter Windows.
- **Python 3**, entwickelt mit Python 3.14: https://www.python.org/downloads/ (bei der Installation „Add python.exe to PATH“ anhaken)
- Python-Pakete installieren:
  ```
  pip install -r requirements.txt
  ```
- **Empfohlen: [ExifTool](https://exiftool.org/)** für das genaue Aufnahmedatum. Bildband sucht es im Suchpfad, unter `%LOCALAPPDATA%\Programs\ExifTool\ExifTool.exe` oder dort, wohin die Umgebungsvariable `BILDBAND_EXIFTOOL` zeigt. Ohne ExifTool kommt das Datum aus Dateiname oder Ordnername.

## Starten

1. Projekt herunterladen: auf GitHub **Code → Download ZIP** und entpacken, oder `git clone`.
2. Beim ersten Start den Album-Ordner angeben. Bildband merkt sich den Ordner:
   ```
   python bildband.py --album "D:\Meine Bilder" --browser
   ```
3. Der Browser öffnet http://localhost:8800. Beim ersten Start baut Bildband den Index auf, das dauert je nach Album einige Minuten.
4. **Am Handy:** Im Fenster steht die Adresse für das WLAN, z. B. `http://192.168.0.23:8800`. Das Handy muss im selben WLAN sein.

Danach reicht ein Doppelklick auf **`Bildband starten.bat`**.

Weitere Optionen:

| Befehl | Wirkung |
|---|---|
| `python bildband.py --nur-pc` | nur auf diesem PC erreichbar, nicht im WLAN |
| `python bildband.py --aus-nach 0` | nie automatisch beenden (Standard: nach 30 Minuten ohne Benutzung) |
| `python bildband.py --ohne-loeschen` | nur ansehen: Löschen, Verschieben und Import abgeschaltet |
| `python bildband.py --index` | Index aktualisieren und beenden |
| `python bildband.py --startlink-einrichten` | Start-Link `bildband://start` für das eigene Windows-Konto einrichten (zum Starten aus dem Browser) |
| `python bildband.py --port 8801` | anderen Port verwenden |

## Datenschutz und Sicherheit

- Alles läuft auf deinem PC. Bildband nutzt keine externen Dienste, keine CDNs, kein Tracking und keine Cookies.
- Bildband schreibt eigene Daten (Index, Vorschaubilder, Tags) nur in den Unterordner `daten\`. Er ist von Git ausgeschlossen.
- Im Album ändert Bildband nur etwas, wenn du ausdrücklich klickst: Ordner verwalten, in den Papierkorb legen, importieren. Endgültig gelöscht wird nie etwas.
- Ausgeliefert werden nur Dateien aus dem Index, über ihre ID. Pfade aus Anfragen verwendet Bildband nie direkt.
- **Hinweis:** Ohne `--nur-pc` ist Bildband für alle Geräte im selben WLAN erreichbar, ohne Passwort. Nutze das nur in einem vertrauenswürdigen Heimnetz. Eine Zugangs-PIN ist geplant.

## Aufbau

```
bildband.py              Start, Optionen, Start-Link
Bildband starten.bat     Start per Doppelklick
kern/                    Server (Python, nur Standardbibliothek + OpenCV/NumPy)
  index.py               Index über das Album, Fingerabdrücke (SHA-256)
  web.py                 HTTP-Server und JSON-API
  vorschau.py            Vorschaubilder und Video-Daumenkino
  tags.py                Tags und Favoriten
  papierkorb.py, ordner.py, eingang.py, iphone*.ps1
web/                     Oberfläche: HTML, CSS, JavaScript (ES-Module, ohne Framework und ohne Build)
docs/                    Projektseite (GitHub Pages)
```

## Lizenz

[MIT](LICENSE)
