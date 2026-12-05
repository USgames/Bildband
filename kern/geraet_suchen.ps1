# Bildband: nur nachsehen, welches Smartphone gerade angeschlossen ist (fuer die Beschriftung der Knoepfe). Liest nichts vom Geraet.
# Ausgabe: eine JSON-Zeile {name} (name = null, wenn keins da ist).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
. (Join-Path $PSScriptRoot 'geraet.ps1')
$g = Finde-Geraet (New-Object -ComObject Shell.Application)
[Console]::Out.WriteLine((@{ name = $(if ($g) { $g.Name } else { $null }) } | ConvertTo-Json -Compress))
