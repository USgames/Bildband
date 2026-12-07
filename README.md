# Bildband

**Dein privates Fotoalbum im Browser – auf dem eigenen PC, ohne Cloud.**

Bildband ist ein kleiner Python-Server, der einen vorhandenen Bilder-Ordner auf deinem PC als schönes, schnelles Fotoalbum zeigt:
am PC im Browser und am Handy über das heimische WLAN. Deine Fotos bleiben, wo sie sind. Es gibt keine Anmeldung, kein Konto,
keine Cloud, keine Werbung und kein Tracking.

📖 Projektseite mit Bildern: **https://usgames.github.io/Bildband/**

🆕 Was ist neu? Siehe die **[Änderungsliste](CHANGELOG.md)**.

![Ordneransicht](docs/bilder/ordner.png)

## Funktionen

- **Ordner und Zeitleiste:** Das Album zeigt deine Ordnerstruktur mit Titelbildern oder alle Aufnahmen nach Jahr und Monat (Datum aus EXIF, Dateiname oder Ordnername).
- **Suche:** Die Lupe oben sucht frei in Ordnernamen, Dateinamen, Tags, Jahren und Monaten. Mehrere Wörter grenzen ein, z. B. „Bremen 2019“ oder „Urlaub Mai“.
- **An diesem Tag:** Auf der Startseite zeigt ein Streifen je früherem Jahr ein Bild, von „vor 1 Jahr“ bis zur ältesten Aufnahme. Gibt es in einem Jahr keins vom heutigen Tag, nimmt Bildband das zeitlich nächste aus diesem Jahr (das Datum steht dann dabei). „Alle …“ zeigt alle Aufnahmen genau von diesem Kalendertag.
- **Karte:** Der Reiter „Karte“ zeigt alle Aufnahmen mit GPS-Position auf einer OpenStreetMap-Karte. Nahe beieinander liegende Aufnahmen werden zusammengefasst. Ein Tipp zeigt die Bilder darunter. Die Positionen liest Bildband einmal im Hintergrund aus (mit ExifTool, sonst nur aus JPEGs).
- **Vollbild:** Mit Pfeiltasten oder Wischen blättern. Das Bild ist ins Fenster eingepasst, ein Klick zeigt es in Originalgröße. Videos werden direkt abgespielt.
  - **Diashow:** **▶ Diashow** neben der Bildgröße (Normal, Groß, Sehr groß) zeigt alle gerade angezeigten Bilder nacheinander. Das geht in jeder Ansicht: Ordner, Tags, Suche, Zeitleiste, Karte und „An diesem Tag“. Im Vollbild startet ▶ oder die Leertaste die Diashow. Der Takt (3, 5, 8 oder 15 Sekunden) lässt sich umschalten. Videos werden übersprungen.
  - **Position:** Die Bildinfos (Taste „i“) zeigen, wo das Bild aufgenommen wurde: Koordinaten und eine kleine Karte mit Stecknadel. Ein Klick öffnet die große Karte am Aufnahmeort, mit den Bildern von dort. Ohne GPS-Angabe steht dort „keine Angabe im Bild“.
  - **Ähnliche Bilder:** „🔁 Ähnliche Bilder“ in den Bildinfos (Taste „a“) sucht im ganzen Album nach optisch ähnlichen Aufnahmen, die ähnlichsten zuerst. Beim ersten Mal vergleicht Bildband jedes Bild einmal (mit Fortschrittsbalken), danach geht es schnell. Genau gleiche Kopien stehen unter „Dubletten“.
  - **Drehen:** ⟲ und ⟳ in den Bildinfos (Taste „i“) drehen ein JPEG verlustfrei. Bildband ändert nur die Ausrichtungsangabe in den EXIF-Daten, die Bilddaten bleiben unangetastet. Tags und Favoriten bleiben erhalten.
- **Bild verschieben:** „↦ Verschieben …“ in den Bildinfos (Taste „v“) legt das gerade gezeigte Bild in einen anderen Ordner. Danach zeigt das Vollbild gleich das nächste Bild, so lässt sich ein Ordner Bild für Bild aufräumen.
- **Herunterladen und Teilen:** Ein einzelnes Bild lädt der Knopf in den Bildinfos im Original herunter. Am Handy teilt er es direkt, z. B. per Messenger. Mehrere ausgewählte Bilder lädt „⬇ Herunterladen“ in der Auswahlleiste als ZIP-Datei.
- **Video-Vorschau:** Fährst du mit der Maus über ein Video oder hältst es am Handy gedrückt, läuft ein Daumenkino.
- **Tags und Favoriten:**
  - Ein Bild kann beliebig viele Tags haben.
  - Viele Bilder lassen sich auf einmal taggen.
  - Nach Tags filterst du über alle Ordner hinweg, auch kombiniert, z. B. „Urlaub + Berge“.
  - Das ♥ markiert Favoriten.
- **Dubletten:** Gleiche Bilder erkennt Bildband am Inhalt (SHA-256), auch wenn sie anders heißen. Die Ansicht zeigt alle Speicherorte. Bei jeder Kopie im Album hakst du „behalten“ an, auch mehrere, z. B. 2 von 3; „Übrige … in den Papierkorb“ legt die anderen in den Papierkorb. Auf Wunsch räumt Bildband auch selbst auf: „Im Album aufräumen …“ behält je Inhalt eine Datei im Album. „Archiv-Kopien aufräumen …“ legt Kopien aus `_Archiv\Duplikate` in den Papierkorb, deren Inhalt auch im Album liegt. Die Datei im Album bleibt dabei immer erhalten.
- **Umzugsfest:** Tags und Favoriten hängen am Inhalt der Datei, nicht am Pfad. Verschiebst oder benennst du eine Datei im Explorer um, bleibt alles erhalten.
- **Änderungen im Explorer:** Bildband liest das Album bei jedem Start neu ein. Hast du bei laufendem Bildband Dateien hineinkopiert, verschoben oder gelöscht, holt **Ordner … → ⟳ Neu einlesen** sie sofort nach. Unveränderte Dateien werden dabei übersprungen.
- **Papierkorb:** Löschen verschiebt nur in `_Archiv\Papierkorb` im Album-Ordner. Von dort lässt sich alles wiederherstellen. Endgültig gelöscht wird nur mit „Papierkorb leeren“, nach zwei Rückfragen. Die Dateien landen dann nicht im Windows-Papierkorb.
- **Ordner verwalten:** Ordner lassen sich anlegen, umbenennen, verschieben und in den Papierkorb legen. Ausgewählte Bilder lassen sich in einen anderen Ordner verschieben oder kopieren, die Kopie wird dabei über ihre Prüfsumme geprüft. Auch der Album-Ordner selbst lässt sich umstellen, z. B. nach dem Umzug auf eine neue Platte.
- **Import:**
  - Neue Bilder kommen per Hochladen (am Smartphone über die Fotoauswahl), per Ziehen & Ablegen oder per USB-Kabel vom Smartphone (Windows). Per USB erkennt Bildband iPhones und Android-Smartphones; ein Android-Gerät muss dafür im USB-Modus „Dateiübertragung“ sein. Die Knöpfe nennen das angeschlossene Gerät beim Namen („Vom iPhone holen“), sonst das zuletzt verwendete oder neutral „Smartphone“. Getestet ist der USB-Abruf bisher nur mit dem iPhone.
  - Sie landen zuerst in einem Eingang: auswählen, taggen, dann ins Album, auch nach Datum vorsortiert.
  - Standardziel ist der Ordner „Import“ 📥. Er steht in der Ordneransicht immer ganz oben, auch solange er noch leer ist; angelegt wird er erst beim ersten Import.
  - Doppeltes erkennt Bildband und importiert es nicht zweimal.
  - Beim USB-Abruf holt Bildband nur Bilder und Videos. Nebendateien wie `.AAE` (Bearbeitungsdaten des iPhones) bleiben weg. Klemmt eine einzelne Datei, wird sie übersprungen und beim nächsten Abruf erneut versucht. Ist „Nach dem Import auf dem Smartphone löschen“ angehakt, entfernt Bildband auch Nebendateien, deren Bild nicht mehr auf dem Smartphone liegt.
  - Hakt der USB-Abruf, geht es auch über den PC: siehe [Bilder vom PC importieren](#bilder-vom-pc-importieren).
  - „🔁 Ähnliche Bilder finden“ schlägt Serienbilder vor: Aufnahmen, die kurz nacheinander entstanden und fast gleich aussehen. Das schärfste ist mit ★ markiert. „Doppler auswählen“ wählt die übrigen aus. Du kannst einzelne davon wieder abwählen und den Rest mit „🗄 Ins Archiv …“ nach `_Archiv\Duplikate\Serien` legen. Bildband schlägt nur vor; ohne deinen Klick passiert nichts. Archivierte Bilder erscheinen nicht im Album und kommen nicht in die Sicherung.
  - Das geht genauso für Ordner, die schon im Album liegen: **Ordner … → 🔁 Ähnliche Bilder finden**.
  - **Sortierhilfe:** Im Ordner „Import“ teilt „🧭 Sortierhilfe“ die Bilder in Gruppen nach Tagen und Ausflügen (neue Gruppe nach mehr als 4 Stunden Pause). Jede Gruppe lässt sich mit einem Klick in einen Ordner verschieben. Liegen in einem Ordner schon Bilder von denselben Tagen, schlägt Bildband ihn vor.
- **Sicherung:** Der Knopf „💾 Sicherung“ auf der Startseite sichert alle Bilder und Videos samt Tags und Favoriten auf eine andere Platte, z. B. eine USB-Platte.
  - Die Platte muss nicht leer sein: Bildband schreibt nur in den Ordner `Bildband-Sicherung` und prüft vorher den Platz.
  - Spätere Sicherungen kopieren nur Neues. Verschobene Dateien werden nur nachgezogen, und jede Datei wird gegen ihre Prüfsumme geprüft.
  - Wahlweise „Genau abgleichen“ (Gelöschtes auch aus der Sicherung entfernen) oder „Komplett neu“.
  - Im Schadensfall spielt „Sicherung zurückspielen“ fehlende Dateien, Tags und Favoriten zurück, auch auf eine neue Platte. Bildband startet dafür auch, wenn das Album fehlt.
- **Alte Videoformate:** AVI, MPG, WMV & Co. wandelt Bildband mit ffmpeg beim ersten Abspielen um. Das Video startet trotzdem sofort.
- **Handy:** Die Oberfläche ist für kleine Bildschirme gebaut, mit großen Tippflächen und dunklem Design.

| Tags kombinieren | Tags für viele Bilder | Am Handy |
|---|---|---|
| ![Tags](docs/bilder/tags.png) | ![Tag-Dialog](docs/bilder/tag-dialog.jpg) | ![Handy](docs/bilder/handy.jpg) |

*Die Bilder in den Screenshots sind gezeichnete Testbilder.*

## Bilder vom PC importieren

Hakt der Abruf per USB-Kabel immer wieder, kannst du die Bilder auch zuerst im Explorer vom Smartphone auf den PC kopieren und von dort importieren:

1. **Ordner kopieren:** Kopiere die Ordner vom Smartphone in einen Ordner **außerhalb** des Albums, zum Beispiel `D:\Fotos vom Handy`. Kopierst du sie direkt in den Album-Ordner „Import“, laufen sie nicht durch den Eingang, und Bildband prüft sie nicht auf Doppelte.
2. **In Bildband übernehmen:** Öffne diesen Ordner im Explorer, markiere alle Unterordner mit **Strg+A** und ziehe sie auf die Import-Seite von Bildband. Bildband liest alle Bilder und Videos darin ein, auch aus weiteren Unterordnern. Nebendateien wie .AAE übergeht es.
3. **Importieren:** Wähle die Bilder wie gewohnt im Eingang aus und tippe auf „Importieren …“.

Bilder, die schon im Album liegen, erkennt Bildband an ihrem Inhalt und übernimmt sie nicht doppelt. Auf diesem Weg kann Bildband die Bilder allerdings nicht auf dem Smartphone löschen. Das erledigst du anschließend in der Fotos- bzw. Galerie-App. Dort landen sie zunächst im Papierkorb des Smartphones und lassen sich noch eine Weile wiederherstellen.

## Voraussetzungen

- **Windows 10/11.** Entwickelt und getestet unter Windows 11. Start-Link und Smartphone-Abruf per USB gibt es nur unter Windows.
- **Python 3**, entwickelt mit Python 3.14: https://www.python.org/downloads/ (bei der Installation „Add python.exe to PATH“ anhaken)
- Python-Pakete installieren:
  ```
  pip install -r requirements.txt
  ```
- **Empfohlen: [ExifTool](https://exiftool.org/)** für das genaue Aufnahmedatum. Bildband sucht es im Suchpfad, unter `%LOCALAPPDATA%\Programs\ExifTool\ExifTool.exe` oder dort, wohin die Umgebungsvariable `BILDBAND_EXIFTOOL` zeigt. Ohne ExifTool kommt das Datum aus Dateiname oder Ordnername.
- **Empfohlen: [ffmpeg](https://ffmpeg.org/)** für ältere Videoformate (AVI, MPG, WMV …), die kein Browser abspielt. Bildband wandelt sie beim ersten Abspielen in ein MP4 um (im Cache unter `daten\video`, das Original bleibt unverändert). Das Video startet schon während der Umwandlung. Installation z. B. mit `winget install Gyan.FFmpeg`. Bildband sucht ffmpeg im Suchpfad, in der winget-Installation oder dort, wohin `BILDBAND_FFMPEG` zeigt. Ohne ffmpeg bietet Bildband an, solche Videos im Videoplayer des PCs zu öffnen.

## Starten

1. Projekt herunterladen: auf GitHub **Code → Download ZIP** und entpacken, oder `git clone`.
2. Beim ersten Start den Album-Ordner angeben. Bildband merkt sich den Ordner:
   ```
   python bildband.py --album "D:\Meine Bilder" --browser
   ```
   Später lässt sich der Ordner auch in der Oberfläche ändern: Startseite → **Ordner … → Album-Ordner ändern …** (nur am PC). Bildband prüft vorher, ob dort dasselbe Album liegt.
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

- Alles läuft auf deinem PC. Bildband nutzt keine CDNs, kein Tracking und keine Cookies.
- Einzige Ausnahme ist die Karte: Ihre Kartenbilder lädt der Browser von OpenStreetMap (tile.openstreetmap.org), aber nur, wenn du den Reiter „Karte“ öffnest oder im Vollbild die Bildinfos eines Bildes mit Position (kleine Karte). Dabei sieht OpenStreetMap deine IP-Adresse und den Kartenausschnitt. Deine Fotos und ihre Positionen verlassen den PC nicht.
- Bildband schreibt eigene Daten (Index, Vorschaubilder, Tags) nur in den Unterordner `daten\`. Er ist von Git ausgeschlossen.
- Im Album ändert Bildband nur etwas, wenn du ausdrücklich klickst: Ordner verwalten, in den Papierkorb oder ins Archiv legen, importieren, ein Bild drehen, eine Sicherung zurückspielen. Endgültig gelöscht wird nur, wenn du den Papierkorb leerst, und nur, was darin liegt.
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
  sicherung.py           Sicherung auf eine andere Platte und Zurückspielen
  umwandeln.py           alte Videoformate mit ffmpeg fürs Abspielen umwandeln
  suche.py               freie Suche, „An diesem Tag“, Sortierhilfe
  serien.py              ähnliche Serienbilder finden
  aehnlich.py            ähnliche Bilder im ganzen Album finden
  karte.py               GPS-Positionen für die Karte auslesen
  bearbeiten.py          verlustfrei drehen, ins Archiv legen
  papierkorb.py, ordner.py, eingang.py
  iphone*.ps1, geraet*.ps1 Smartphone (iPhone/Android) per USB über die Windows-Shell
web/                     Oberfläche: HTML, CSS, JavaScript (ES-Module, ohne Framework und ohne Build)
docs/                    Projektseite (GitHub Pages)
```

## Änderungen

Was neu ist und was sich verbessert hat, steht in der [Änderungsliste](CHANGELOG.md).

## Lizenz

[MIT](LICENSE)
