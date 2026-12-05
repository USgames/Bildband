# Bildband: neue Aufnahmen vom per USB angeschlossenen iPhone holen (nur lesen auf dem iPhone).
# Windows bindet das iPhone nicht als Laufwerk ein; der Zugriff laeuft ueber die Windows-Shell (wie im Explorer).
# Ausgabe: eine JSON-Zeile je Ereignis (art = geraet | gesamt | datei | fehler). Fehlertexte macht Python daraus.
#
# Erfahrungen mit dem iPhone (Dezember 2026):
# - Fotos liegen unter "Internal Storage" in Monatsordnern wie 202605_a (kein DCIM).
# - FolderItem.Size ist 0 und ModifyDate 1899; die echten Werte liefern System.Size und System.DateModified.
# - Ist das iPhone gesperrt, bleibt die Kopie bei 0 Byte stehen: dann sofort abbrechen statt ewig zu warten.
param([string]$Ziel, [string]$Bekannt, [string]$Seit, [string]$Endungen)
# Nur Bilder und Videos holen (Liste von Python, z. B. ".jpg,.heic,.mov"); .AAE (Bearbeitungsdaten des iPhones) usw. nicht
$erlaubt = @{}
foreach ($x in ($Endungen -split ',')) { if ($x) { $erlaubt[$x.ToLower()] = 1 } }
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Melde($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
function Eigenschaft($it, $name) { try { return $it.ExtendedProperty($name) } catch { return $null } }

$bekannteListe = @{}
if ($Bekannt -and (Test-Path -LiteralPath $Bekannt)) {
    foreach ($z in [IO.File]::ReadAllLines($Bekannt)) { if ($z) { $bekannteListe[$z] = 1 } }
}
$ab = $null
if ($Seit) { try { $ab = [datetime]::ParseExact($Seit, 'yyyy-MM-dd', $null) } catch { $ab = $null } }
$abMonat = if ($ab) { $ab.ToString('yyyyMM') } else { $null }

$sh = New-Object -ComObject Shell.Application
. (Join-Path $PSScriptRoot 'geraet.ps1')
$geraet = Finde-Geraet $sh
if (-not $geraet) { Melde @{ art = 'fehler'; code = 'kein_geraet' }; exit 0 }
Melde @{ art = 'geraet'; name = $geraet.Name }

$speicher = @($geraet.GetFolder.Items() | Where-Object { $_.IsFolder })
if ($speicher.Count -eq 0) { Melde @{ art = 'fehler'; code = 'gesperrt' }; exit 0 }

# Ordner sammeln: Monatsordner (202605_a) vor dem Startdatum gar nicht erst oeffnen
$ordnerListe = New-Object System.Collections.ArrayList
function Ordner($folder) {
    foreach ($it in $folder.Items()) {
        if (-not $it.IsFolder) { continue }
        if ($it.Name -like '.*') { continue }   # Android: .thumbnails usw. sind nur Vorschaubilder
        if ($abMonat -and $it.Name -match '^(\d{6})_' -and $Matches[1] -lt $abMonat) { continue }
        [void]$ordnerListe.Add($it)
    }
}
foreach ($s in $speicher) {
    $dcim = $s.GetFolder.Items() | Where-Object { $_.Name -eq 'DCIM' } | Select-Object -First 1
    Ordner $(if ($dcim) { $dcim.GetFolder } else { $s.GetFolder })
}

# Dateien: nur neue (noch nie geholte) und ab dem gewuenschten Datum, aelteste zuerst
$neu = New-Object System.Collections.ArrayList
$nr = 0
foreach ($o in ($ordnerListe | Sort-Object Name)) {
    $nr++   # Fortschritt melden: das Auflisten dauert je Ordner etliche Sekunden
    Melde @{ art = 'suche'; i = $nr; n = $ordnerListe.Count; name = $o.Name; gefunden = $neu.Count }
    foreach ($it in $o.GetFolder.Items()) {
        if ($it.IsFolder) { continue }
        if ($erlaubt.Count -and -not $erlaubt.ContainsKey([IO.Path]::GetExtension($it.Name).ToLower())) { continue }
        $groesse = Eigenschaft $it 'System.Size'
        $datum = Eigenschaft $it 'System.DateModified'
        $schluessel = "$($it.Name)|$groesse"
        if ($bekannteListe.ContainsKey($schluessel)) { continue }
        if ($ab -and $datum -and $datum -lt $ab) { continue }
        [void]$neu.Add(@{ item = $it; groesse = $groesse; datum = $datum; schluessel = $schluessel; ordner = $o.Name })
    }
}
Melde @{ art = 'gesamt'; n = $neu.Count }

$tmp = Join-Path $Ziel 'kopie'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$tmpNs = $sh.NameSpace($tmp)
# Fehlerdialoge des Explorers (z. B. Android: "Der angeforderte Wert kann nicht ermittelt werden") sonst haengt CopyHere ewig
$wache = [hashtable]::Synchronized(@{ n = 0 })
[void](Starte-Dialogwache $wache)
$fehlerFolge = 0   # mehrere Fehlschlaege hintereinander: Geraet gesperrt oder getrennt -> abbrechen; ein einzelner: ueberspringen
foreach ($e in $neu) {
    $it = $e.item
    Get-ChildItem -LiteralPath $tmp -File | Remove-Item -Force
    $mtime = $null
    if ($e.datum) { try { $mtime = [double]([DateTimeOffset]$e.datum).ToUnixTimeSeconds() } catch { } }
    $dialogeVorher = $wache.n
    $tmpNs.CopyHere($it, 20)   # 4 = ohne Fortschrittsfenster, 16 = ohne Rueckfragen
    # Kopieren laeuft asynchron: warten, bis die Datei vollstaendig ist (Groesse erreicht oder stabil)
    $datei = $null; $letzte = -1; $ruhig = 0; $nullSeit = 0
    for ($i = 0; $i -lt 2400; $i++) {   # hoechstens 10 Minuten (grosse Videos)
        Start-Sleep -Milliseconds 250
        if ($wache.n -ne $dialogeVorher) { break }   # Windows meldete einen Kopierfehler: diese Datei ueberspringen
        $f = Get-ChildItem -LiteralPath $tmp -File | Select-Object -First 1
        $laenge = if ($f) { $f.Length } else { 0 }
        if ($laenge -eq 0) {
            $nullSeit++
            if ($nullSeit -ge 120) { break }   # 30 s ohne ein einziges Byte: iPhone gesperrt oder getrennt
            continue
        }
        if ($laenge -eq $letzte) { $ruhig++ } else { $ruhig = 0 }
        $letzte = $laenge
        $fertig = ($e.groesse -and $laenge -eq $e.groesse) -or $ruhig -ge 8
        if ($fertig) {
            try { $s = [IO.File]::Open($f.FullName, 'Open', 'Read', 'None'); $s.Close(); $datei = $f; break } catch { }
        }
    }
    if (-not $datei) {
        Get-ChildItem -LiteralPath $tmp -File | Remove-Item -Force -ErrorAction SilentlyContinue
        $fehlerFolge++
        if ($fehlerFolge -ge 3) {
            Melde @{ art = 'fehler'; code = 'kopie'; name = $it.Name }
            exit 0   # nicht weiter versuchen: bei gesperrtem Geraet wuerde jede Datei haengen
        }
        Melde @{ art = 'uebersprungen'; name = $it.Name }   # einzelne Datei klemmt: weiter mit der naechsten
        continue
    }
    $fehlerFolge = 0
    $einzeln = Join-Path $Ziel ([guid]::NewGuid().ToString() + '.teil')
    Move-Item -LiteralPath $datei.FullName -Destination $einzeln
    Melde @{ art = 'datei'; pfad = $einzeln; name = $datei.Name; original = $it.Name; schluessel = $e.schluessel; mtime = $mtime;
             ordner = $e.ordner; groesse = $e.groesse }
}
