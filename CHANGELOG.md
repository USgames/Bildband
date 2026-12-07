# Änderungsliste

Hier steht, was sich an Bildband geändert hat, das Neueste zuerst.

**Neu** steht für neue Funktionen, **Verbessert** für Änderungen an vorhandenen Funktionen, **Behoben** für Fehlerkorrekturen.

## 7. Dezember 2026

- **Behoben:** Nach „Ähnliche Bilder“ führte „Zurück“ in die Ordneransicht statt zum Bild, von dem die Suche ausging. Jetzt öffnet „Zurück“ (Knopf ←, Browser oder Maustaste) wieder genau dieses Bild im Vollbild, samt Blättern durch die Liste von vorher. Das gilt auch über mehrere Suchen hintereinander. Dazu gibt es auf der Ergebnisseite den Knopf **„← Zurück zum Bild“**.
- **Neu:** Neben „Bildband“ oben links steht ein **Home-Knopf** mit Haus-Symbol. Ein Klick führt von überall zur Startseite. Auf der Startseite selbst ist er gelb hervorgehoben.
- **Neu:** Der Infobereich im Vollbild zeigt die **Position** des Bildes. Hat das Bild eine GPS-Angabe, stehen dort die Koordinaten und eine kleine Karte mit Stecknadel. Ein Klick darauf öffnet die große Karte, nah am Aufnahmeort. Das Bild ist dort hervorgehoben, und die Bilder an dieser Stelle stehen gleich darunter. Ohne Position steht dort „keine Angabe im Bild“.
- **Neu:** **„🔁 Ähnliche Bilder“** im Vollbild (im Infobereich oder mit Taste A) sucht im ganzen Album nach optisch ähnlichen Aufnahmen. Die ähnlichsten erscheinen zuerst. Beim ersten Mal vergleicht Bildband alle Bilder einmal (mit Fortschrittsbalken), danach geht die Suche schnell. Genau gleiche Kopien stehen weiter unter „Dubletten“.
- **Verbessert:** In der Dubletten-Liste steht bei jeder Kopie ein Häkchen **„behalten“** statt „nur dieses behalten“. So lassen sich auch z. B. 2 von 3 Kopien behalten. Der Knopf „Übrige … in den Papierkorb“ geht erst, wenn mindestens eine Kopie angehakt ist. Vor dem Löschen zeigt eine Rückfrage, was bleibt und was geht.
- **Verbessert:** **Favoriten gehen jetzt dort, wo Tags vergeben werden.**
  - Im Tag-Dialog steht oben ein Schalter **„♡ Als Favorit markieren“ / „♥ Favorit“**. Er wirkt für ein einzelnes Bild und genauso für eine ganze Auswahl. Bei einer gemischten Auswahl zeigt er z. B. „3/10“.
  - Im Info-Bereich des Vollbilds steht neben „🏷 Tags ändern …“ ein Knopf **„♡ Als Favorit“**, zusätzlich zum Herz oben und der Taste F.
- **Neu:** Oben gibt es den Reiter **„♥ Favoriten“**. Ein Klick zeigt alle Favoriten.
- **Behoben:** Bei mittlerer Fensterbreite rutschten die Reiter oben über das Logo. Jetzt bleibt alles in einer Zeile. Auf dem Handy lassen sich die Reiter seitlich schieben, und der aktive Reiter ist immer sichtbar.
- **Verbessert:** **„Auswählen“ steht jetzt unten in der Leiste** statt oben in der Titelzeile. In jeder Ansicht mit Bildern (Ordner, Zeitleiste, Tags, Favoriten, Suche, Karte, „An diesem Tag“) wartet unten eine Leiste mit **„☑ Auswählen“** und **„Alle (n) auswählen“**.
  - Auswählen, Alle und danach Tags, Favorit, Verschieben usw. liegen so in einer Ebene.
  - Alle Bilder taggen geht in zwei Klicks: „Alle (n) auswählen“, dann „🏷 Tags …“.
  - Nach „Fertig“ bleibt die Leiste in Bereitschaft. Auf Seiten ohne Bilder (Import, Sicherung, Tag-Übersicht) ist sie ausgeblendet.

## 6. Dezember 2026

- **Behoben:** Nach einer Sicherung bot die Sicherungsseite weiter „Ein Klick sichert noch Tags und Favoriten“ an, obwohl schon alles gesichert war. Jetzt erkennt Bildband, ob Tags und Favoriten seit der letzten Sicherung auf dieser Platte geändert wurden.
  - Ist alles aktuell, zeigt der Knopf „✓ Sicherung auf G: ist aktuell“ und es gibt nichts zu tun.
  - Wurden nur Tags oder Favoriten geändert, heißt der Knopf „💾 Tags und Favoriten auf G: sichern“.
  - Bei einer Sicherung aus einer älteren Bildband-Version sagt die Seite offen, dass sie das noch nicht erkennen kann. Nach einem Klick zeigt sie künftig „ist aktuell“.
- **Neu:** Die Sicherungsseite hat einen **Verlauf**. Er zeigt, was wann durchgeführt wurde: Sicherung aktualisiert, genau abgeglichen, komplett neu gesichert oder zurückgespielt.
  - Bei jedem Eintrag steht, ob es **erfolgreich**, **mit Problemen**, **abgebrochen** oder **fehlgeschlagen** war.
  - Dazu gibt es Datum, Dauer und Platte sowie die Zahl der kopierten, verschobenen und entfernten Dateien. Bei Problemen werden die betroffenen Dateien angezeigt.
  - Die letzten 10 Einträge sind sofort sichtbar, ältere über „Alle Einträge anzeigen“.
  - Jeder Eintrag lässt sich über das Papierkorb-Symbol 🗑 löschen (mit Rückfrage). An Album und Sicherung ändert das nichts.
- **Verbessert:** Auf der Sicherungsseite ist klarer, welcher Knopf was startet.
  - „Sichern“ und „Zurückspielen“ stehen in getrennten, farbig umrandeten Bereichen (gelb und blau).
  - Die Knöpfe sagen genau, was passiert, z. B. „💾 Sicherung auf G: starten“ oder „⏪ 3 Dateien von G: ins Album zurückspielen“.
  - Neben jedem Knopf steht, was ein Klick bewirkt oder warum der Knopf gerade nicht geht.
- **Verbessert:** Sicherung und Zurückspielen laufen sicher bis zum Ende.
  - Bildband beendet sich währenddessen nie wegen Untätigkeit. Die Wartezeit bis zum automatischen Beenden beginnt erst, wenn die Sicherung fertig ist – so lässt sich das Ergebnis danach noch ansehen.
  - Windows geht währenddessen nicht von selbst in den Energiesparmodus. Der Bildschirm darf trotzdem ausgehen.
- **Verbessert:** Öffnest du die Seite **Sicherung** erneut, während eine Sicherung läuft (z. B. nach versehentlichem Schließen des Fensters), sind Ziel-Platte und Art der Sicherung so gewählt wie beim Start. Beim Zurückspielen gilt das für die Quell-Platte und das Ziel.
- **Neu:** Der Knopf **„🧹 Import zurücksetzen …“** auf der Import-Seite räumt Bildbands Arbeitsreste im Ordner `daten` auf.
  - Er entfernt halbe Übertragungen, Zwischenkopien vom Smartphone, verwaiste Vorschaubilder und alte Fehlermeldungen.
  - Auf Wunsch vergisst er auch die Liste der Fotos, die Bildband noch auf dem Smartphone löschen würde.
  - Album und Bilder im Eingang bleiben unverändert.
- **Behoben:** Beim Löschen auf dem Smartphone konnte die Meldung „Datei kann nicht entfernt werden … von einem anderen Prozess verwendet“ das Löschen abbrechen.
- **Verbessert:** „Ähnliche Serien finden“ heißt jetzt verständlicher **„Ähnliche Bilder finden“**.
- **Verbessert:** Die Diashow geht jetzt in jeder Ansicht, nicht nur im Ordner. Der Knopf **„▶ Diashow“** steht neben der Bildgröße (Normal, Groß, Sehr groß) und zeigt genau die Bilder, die gerade zu sehen sind: Ordner, Tags, Suche, Zeitleiste, Karte oder „An diesem Tag“. Im Ordnermenü steht er nicht mehr.
- **Verbessert:** Ordnernamen als Tags wechseln beim Verschieben jetzt sofort und vollständig.
  - Ein Bild verliert den Tag des alten Ordners, auch wenn du ihn von Hand oder beim Import vergeben hattest.
  - Es bekommt gleich den Namen des neuen Ordners als Tag.
  - Ordner, die nur ein Jahr, einen Monat oder ein Datum als Namen tragen, ergeben keinen Tag.
  - Das gilt für einzelne Bilder (Auswahl und Vollbild) und für verschobene oder umbenannte Ordner.

## 5. Dezember 2026

### Import und Smartphone

- **Behoben:** „Nach dem Import auf dem Smartphone löschen“ fiel aus, wenn beim Ende des Imports noch ein Abruf lief. Jetzt merkt Bildband das Löschen vor und startet es automatisch, sobald der Abruf fertig ist.
- **Verbessert:** Beim Löschen auf dem Smartphone übergeht Bildband Dateien, die von einem anderen Gerät stammen (z. B. vom iPhone, während ein Android angeschlossen ist), ohne Fehlermeldung.
- **Neu:** Ganze Ordner samt Unterordnern lassen sich auf die Import-Seite ziehen, auch mehrere auf einmal. Nebendateien wie .AAE übergeht Bildband dabei.
- **Neu:** Der Knopf „⤼ Schon im Album überspringen“ nimmt alle Dateien aus dem Eingang, die schon im Album liegen.
- **Neu:** Eine Anleitung erklärt, wie man Bilder vom PC importiert, wenn der Abruf per USB-Kabel hakt.
- **Verbessert:** Die Import-Seite ist übersichtlicher.
  - Eine deutlich markierte Ablagefläche mit Ordnersymbol nimmt hineingezogene Dateien und Ordner an.
  - Der Abruf per USB-Kabel hat einen eigenen Kasten.
- **Verbessert:** Neben iPhones erkennt Bildband jetzt auch Android-Smartphones am USB-Kabel.
  - Die Knöpfe nennen das Gerät mit dem Namen, den es selbst meldet. Ist keines angeschlossen, steht dort das zuletzt verwendete Gerät, sonst „Smartphone“.
- **Verbessert:** Per USB holt Bildband nur Bilder und Videos.
  - Einzelne Dateien, die sich nicht kopieren lassen, überspringt es und versucht sie beim nächsten Abruf erneut.
  - Fehlerdialoge von Windows beim Kopieren schließt Bildband selbst, statt hängen zu bleiben.
- **Verbessert:** Beim Löschen auf dem Smartphone verschwinden auch die zugehörigen Nebendateien wie .AAE.
- **Verbessert:** Nach einem abgebrochenen Import kopiert Bildband Dateien, die schon im Ziel liegen, nicht noch einmal. Das geht deutlich schneller.
- **Verbessert:** Das gewählte Datum „Aufnahmen ab“ bleibt während des Abrufs stehen.
- **Verbessert:** Der Import-Dialog schlägt als Ziel den zuletzt geöffneten Ordner vor.
- **Verbessert:** Der Abruf zeigt seinen Fortschritt mit Balken und Prozent an, schon während der Suche („Ordner x von n“).
- **Verbessert:** Das Kästchen „Nach dem Import auf dem Smartphone löschen“ lässt sich schon beim Abruf setzen.
- **Neu:** Bildband schlägt ähnliche Serienbilder vor. Überzählige Bilder lassen sich ins Archiv legen statt ins Album.

### Ansehen und Ordnen

- **Neu:** Im Vollbild lässt sich das gezeigte Bild in einen anderen Ordner verschieben, per Knopf „↦ Verschieben …“ oder Taste V.
- **Neu:** Freie Suche über Ordner, Dateinamen, Tags und Datum.
- **Neu:** „An diesem Tag“ zeigt auf der Startseite ein Bild je Jahr, ab „vor 1 Jahr“ bis zum ältesten.
- **Neu:** Eine Karte zeigt die Aufnahmeorte (Kartenbilder von OpenStreetMap).
- **Neu:** Diashow.
- **Neu:** JPEGs lassen sich verlustfrei drehen.
- **Neu:** Bilder lassen sich herunterladen und am Handy teilen, mehrere auf einmal als ZIP-Datei.
- **Neu:** Serien ähnlicher Bilder lassen sich auch im Album finden.
- **Neu:** Eine Sortierhilfe schlägt Ordner für ungeordnete Bilder vor.
- **Neu:** Ausgewählte Dateien lassen sich in einen anderen Ordner kopieren. Bildband prüft die Kopie per Prüfsumme und überschreibt nie etwas.
- **Neu:** Dubletten:
  - eindeutige Knöpfe;
  - „Archiv-Kopien aufräumen“;
  - „alles löschen“ je Gruppe, mit zusätzlicher Rückfrage.
- **Verbessert:** Die Startseite zeigt den Papierkorb oben.
  - Der Import-Ordner steht immer ganz oben.
  - Die Ordnerkacheln werden wieder richtig dargestellt.

### Start und Dokumentation

- **Neu:** Bildband startet auch ohne Album-Ordner.
  - Tags lassen sich schon beim Import vergeben.
- **Verbessert:** README und Projektseite beschreiben die Sicherung, „Neu einlesen“, den Album-Ordner und alte Videoformate.
  - Sie sagen jetzt auch klar, dass „Papierkorb leeren“ endgültig löscht.

## 4. Dezember 2026

- Erste Version auf GitHub:
  - Ordneransicht und Zeitleiste;
  - Tags und Favoriten;
  - Dubletten;
  - Papierkorb;
  - Import vom iPhone;
  - Sicherung auf eine eigene Platte.
