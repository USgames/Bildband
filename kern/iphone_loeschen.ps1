# Bildband: Aufnahmen auf dem iPhone loeschen, die nachweislich im Album liegen.
# Sicher: Die Datei wird vom iPhone auf den PC VERSCHOBEN (MoveHere). Python vergleicht danach die Pruefsumme
# mit der Kopie im Album und entfernt die verschobene Datei erst dann. Es gibt also nie null Kopien.
# Eingabe: -Liste = Textdatei, je Zeile "ordner<TAB>name<TAB>groesse"; -Ziel = leerer Ordner fuer die verschobenen Dateien.
# Ausgabe: JSON-Zeilen (art = geraet | verschoben | fehler).
param([string]$Liste, [string]$Ziel)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Melde($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
function Eigenschaft($it, $name) { try { return $it.ExtendedProperty($name) } catch { return $null } }

$sh = New-Object -ComObject Shell.Application
$geraet = $null
foreach ($it in $sh.NameSpace(17).Items()) { if ($it.Name -match 'iPhone|iPad|Apple') { $geraet = $it; break } }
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
$zielNs = $sh.NameSpace($Ziel)
foreach ($zeile in [IO.File]::ReadAllLines($Liste)) {
    if (-not $zeile) { continue }
    $ordnerName, $name, $groesse = $zeile -split "`t"
    $groesse = [int64]$groesse
    $o = $ordnerNach[$ordnerName]
    $it = if ($o) { Finde $o $name } else { $null }
    if (-not $it) { Melde @{ art = 'fehler'; code = 'nicht_gefunden'; name = $name; weiter = $true }; continue }
    if ((Eigenschaft $it 'System.Size') -ne $groesse) { Melde @{ art = 'fehler'; code = 'nicht_gefunden'; name = $name; weiter = $true }; continue }

    Get-ChildItem -LiteralPath $Ziel -File | Remove-Item -Force
    $zielNs.MoveHere($it, 20)   # 4 = ohne Fortschrittsfenster, 16 = ohne Rueckfragen
    $datei = $null; $nullSeit = 0; $letzte = -1; $ruhig = 0
    for ($i = 0; $i -lt 2400; $i++) {
        Start-Sleep -Milliseconds 250
        $f = Get-ChildItem -LiteralPath $Ziel -File | Select-Object -First 1
        $laenge = if ($f) { $f.Length } else { 0 }
        if ($laenge -eq 0) { $nullSeit++; if ($nullSeit -ge 120) { break }; continue }
        if ($laenge -eq $letzte) { $ruhig++ } else { $ruhig = 0 }
        $letzte = $laenge
        if ($laenge -eq $groesse -or $ruhig -ge 8) {
            try { $st = [IO.File]::Open($f.FullName, 'Open', 'Read', 'None'); $st.Close(); $datei = $f; break } catch { }
        }
    }
    if (-not $datei) { Melde @{ art = 'fehler'; code = 'verschieben'; name = $name }; exit 0 }
    # Ist die Datei auf dem iPhone wirklich weg? (MoveHere loescht erst nach dem Kopieren)
    $weg = $false
    for ($i = 0; $i -lt 40; $i++) { if (-not (Finde $o $name)) { $weg = $true; break }; Start-Sleep -Milliseconds 250 }
    $einzeln = Join-Path $Ziel ([guid]::NewGuid().ToString() + '.teil')
    Move-Item -LiteralPath $datei.FullName -Destination $einzeln
    Melde @{ art = 'verschoben'; pfad = $einzeln; ordner = $ordnerName; name = $name; geloescht = $weg }
    if (-not $weg) { exit 0 }   # iPhone laesst Loeschen nicht zu: nicht weiter versuchen
}
