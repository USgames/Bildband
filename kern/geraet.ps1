# Bildband: angeschlossenes Smartphone unter "Dieser PC" finden (wird von iphone.ps1 und iphone_loeschen.ps1 eingebunden).
# iPhone/iPad werden am Namen erkannt. Andere Smartphones (Android im USB-Modus "Dateiuebertragung") erscheinen dort
# unter ihrem Modellnamen; erkannt werden sie daran, dass sie kein Laufwerk sind und einen DCIM-Ordner haben.
function Finde-Geraet($sh) {
    $alle = @($sh.NameSpace(17).Items() | Where-Object { $_.IsFolder })
    foreach ($it in $alle) { if ($it.Name -match 'iPhone|iPad|Apple') { return $it } }
    $tragbar = @($alle | Where-Object { $_.Path -notmatch '^[A-Za-z]:\\' -and $_.Path -notmatch '^\\\\' })
    foreach ($g in $tragbar) {
        try {
            foreach ($s in @($g.GetFolder.Items() | Where-Object { $_.IsFolder })) {
                if (@($s.GetFolder.Items() | Where-Object { $_.Name -eq 'DCIM' }).Count) { return $g }
            }
        } catch { }
    }
    return $null
}
