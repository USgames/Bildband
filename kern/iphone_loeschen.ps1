# Bildband: Aufnahmen auf dem iPhone loeschen, die nachweislich im Album liegen.
# Sicher: Die Datei wird vom iPhone auf den PC VERSCHOBEN (MoveHere). Python vergleicht danach die Pruefsumme
# mit der Kopie im Album und entfernt die verschobene Datei erst dann. Es gibt also nie null Kopien.
# Eingabe: -Liste = Textdatei, je Zeile "ordner<TAB>name<TAB>groesse"; -Ziel = leerer Ordner fuer die verschobenen Dateien.
# Ausgabe: JSON-Zeilen (art = geraet | verschoben | fehler).
param([string]$Liste, [string]$Ziel, [string]$Endungen)
# Nebendateien (z. B. .AAE = Bearbeitungsdaten des iPhones) gehoeren zu einem Bild mit derselben Nummer (IMG_5154.HEIC,
# IMG_E5154.JPG, IMG_5154.AAE, IMG_O5154.AAE). Sie werden mit entfernt, sobald im Ordner kein Bild/Video dieser Nummer mehr liegt.
$medien = @{}
foreach ($x in ($Endungen -split ',')) { if ($x) { $medien[$x.ToLower()] = 1 } }
function Schluessel($name) { if ($name -match '^([A-Za-z]+)_[A-Z]?(\d+)') { return "$($Matches[1].ToUpper())_$($Matches[2])" }; return $null }
$betroffen = @{}   # Ordner, in denen in diesem Lauf Bilder geloescht wurden (nur dort wird nach Nebendateien gesehen)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Melde($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
function Eigenschaft($it, $name) { try { return $it.ExtendedProperty($name) } catch { return $null } }

$sh = New-Object -ComObject Shell.Application
. (Join-Path $PSScriptRoot 'geraet.ps1')
$geraet = Finde-Geraet $sh
if (-not $geraet) { Melde @{ art = 'fehler'; code = 'kein_geraet' }; exit 0 }
Melde @{ art = 'geraet'; name = $geraet.Name }
$speicher = @($geraet.GetFolder.Items() | Where-Object { $_.IsFolder })
if ($speicher.Count -eq 0) { Melde @{ art = 'fehler'; code = 'gesperrt' }; exit 0 }

# Monatsordner des iPhones nach Namen (202612_a ...)
$ordnerNach = @{}
foreach ($s in $speicher) {
    $wurzel = $s.GetFolder
    $dcim = $wurzel.Items() | Where-Object { $_.Name -eq 'DCIM' } | Select-Object -First 1
    if ($dcim) { $wurzel = $dcim.GetFolder }
    foreach ($o in $wurzel.Items()) { if ($o.IsFolder) { $ordnerNach[$o.Name] = $o } }
}
function Finde($ordner, $name) {
    foreach ($it in $ordner.GetFolder.Items()) { if (-not $it.IsFolder -and $it.Name -eq $name) { return $it } }
    return $null
}

New-Item -ItemType Directory -Force -Path $Ziel | Out-Null
# Die gerade uebertragene Datei landet in einem eigenen Unterordner; fertige .teil-Dateien liegen in $Ziel und
# werden von Bildband geprueft. So raeumt das Skript nie eine Datei weg, die Bildband gerade liest.
$jetzt = Join-Path $Ziel 'jetzt'
New-Item -ItemType Directory -Force -Path $jetzt | Out-Null
$zielNs = $sh.NameSpace($jetzt)
# Fehlerdialoge des Explorers schliessen, sonst haengt MoveHere ewig (siehe geraet.ps1)
$wache = [hashtable]::Synchronized(@{ n = 0 })
[void](Starte-Dialogwache $wache)

# Nebendateien ohne zugehoeriges Bild entfernen (gleiches Verfahren: auf den PC verschieben, dort wegwerfen).
# Eigener Unterordner, damit die noch nicht gepruefte .teil-Datei des letzten Bildes nicht mit weggeraeumt wird.
# Erfasst auch Reste frueherer Laeufe im selben Ordner (Bilder per USB geloescht, .AAE war liegen geblieben).
function Nebendateien {
    if ($medien.Count -eq 0) { return }
    $nebenZiel = Join-Path $Ziel 'neben'
    New-Item -ItemType Directory -Force -Path $nebenZiel | Out-Null
    $nebenNs = $sh.NameSpace($nebenZiel)
    foreach ($ordnerName in @($betroffen.Keys)) {
        $o = $ordnerNach[$ordnerName]; if (-not $o) { continue }
        $items = @($o.GetFolder.Items() | Where-Object { -not $_.IsFolder })
        $noch = @{}
        foreach ($it in $items) { if ($medien.ContainsKey([IO.Path]::GetExtension($it.Name).ToLower())) { $k = Schluessel $it.Name; if ($k) { $noch[$k] = 1 } } }
        foreach ($it in $items) {
            if ($medien.ContainsKey([IO.Path]::GetExtension($it.Name).ToLower())) { continue }
            $k = Schluessel $it.Name
            if (-not $k -or $noch.ContainsKey($k)) { continue }   # Bild dieser Nummer ist noch da: Nebendatei bleibt
            $name = $it.Name
            Get-ChildItem -LiteralPath $nebenZiel -File | Remove-Item -Force
            try { $nebenNs.MoveHere($it, 20) } catch { }
            $weg = $false
            for ($i = 0; $i -lt 40; $i++) {
                Start-Sleep -Milliseconds 250
                if (-not (Finde $o $name)) { $weg = $true; break }
            }
            Get-ChildItem -LiteralPath $nebenZiel -File | Remove-Item -Force -ErrorAction SilentlyContinue
            Melde @{ art = 'neben'; name = $name; geloescht = $weg }
        }
    }
}
foreach ($zeile in [IO.File]::ReadAllLines($Liste)) {
    if (-not $zeile) { continue }
    $ordnerName, $name, $groesse = $zeile -split "`t"
    $groesse = [int64]$groesse
    $o = $ordnerNach[$ordnerName]
    # Ordner gibt es auf diesem Geraet gar nicht: Datei stammt von einem anderen Smartphone, still uebergehen
    if (-not $o) { Melde @{ art = 'anderes_geraet'; name = $name }; continue }
    $it = Finde $o $name
    if (-not $it) { Melde @{ art = 'fehler'; code = 'nicht_gefunden'; name = $name; weiter = $true }; continue }
    if ((Eigenschaft $it 'System.Size') -ne $groesse) { Melde @{ art = 'fehler'; code = 'nicht_gefunden'; name = $name; weiter = $true }; continue }

    Get-ChildItem -LiteralPath $jetzt -File | Remove-Item -Force -ErrorAction SilentlyContinue
    $dialogeVorher = $wache.n
    $zielNs.MoveHere($it, 20)   # 4 = ohne Fortschrittsfenster, 16 = ohne Rueckfragen
    $datei = $null; $nullSeit = 0; $letzte = -1; $ruhig = 0
    for ($i = 0; $i -lt 2400; $i++) {
        Start-Sleep -Milliseconds 250
        if ($wache.n -ne $dialogeVorher) { break }   # Kopierfehler gemeldet: abbrechen, nichts als geloescht melden
        $f = Get-ChildItem -LiteralPath $jetzt -File | Select-Object -First 1
        $laenge = if ($f) { $f.Length } else { 0 }
        if ($laenge -eq 0) { $nullSeit++; if ($nullSeit -ge 120) { break }; continue }
        if ($laenge -eq $letzte) { $ruhig++ } else { $ruhig = 0 }
        $letzte = $laenge
        if ($laenge -eq $groesse -or $ruhig -ge 8) {
            try { $st = [IO.File]::Open($f.FullName, 'Open', 'Read', 'None'); $st.Close(); $datei = $f; break } catch { }
        }
    }
    if (-not $datei) { Melde @{ art = 'fehler'; code = 'verschieben'; name = $name }; Nebendateien; exit 0 }
    # Ist die Datei auf dem iPhone wirklich weg? (MoveHere loescht erst nach dem Kopieren)
    $weg = $false
    for ($i = 0; $i -lt 40; $i++) { if (-not (Finde $o $name)) { $weg = $true; break }; Start-Sleep -Milliseconds 250 }
    $einzeln = Join-Path $Ziel ([guid]::NewGuid().ToString() + '.teil')
    Move-Item -LiteralPath $datei.FullName -Destination $einzeln
    Melde @{ art = 'verschoben'; pfad = $einzeln; ordner = $ordnerName; name = $name; geloescht = $weg }
    if (-not $weg) { Nebendateien; exit 0 }   # iPhone laesst Loeschen nicht zu: nicht weiter versuchen
    $betroffen[$ordnerName] = 1
}
Nebendateien
