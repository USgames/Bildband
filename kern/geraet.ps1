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

# Fehlerdialog des Explorers schliessen ("Fehler beim Kopieren der Datei bzw. des Ordners", z. B. Android:
# "Der angeforderte Wert kann nicht ermittelt werden"). Solange er offen ist, blockiert CopyHere/MoveHere fuer immer.
# Liefert die Zahl der geschlossenen Dialoge. Nur Fenster des angegebenen Prozesses werden angefasst.
function Schliesse-Kopierfehler([int]$prozess) {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $A = [Windows.Automation.AutomationElement]
    $n = 0
    $wurzel = $A::RootElement
    $nurWir = New-Object Windows.Automation.PropertyCondition($A::ProcessIdProperty, $prozess)
    foreach ($w in $wurzel.FindAll('Children', $nurWir)) {
        $fehler = $w.FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition($A::NameProperty, 'Fehler beim Kopieren der Datei bzw. des Ordners')))
        if (-not $fehler) {   # englisches Windows
            $fehler = $w.FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition($A::NameProperty, 'Error Copying File or Folder')))
        }
        if (-not $fehler) { continue }
        $ok = $fehler.FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition($A::NameProperty, 'OK')))
        # Der OK-Knopf ist ein echtes Fenster (CCPushButton) ohne UIA-Muster: Klick per BM_CLICK schicken
        if ($ok -and $ok.Current.NativeWindowHandle) {
            if (-not ('BildbandFenster' -as [type])) {
                Add-Type 'using System; using System.Runtime.InteropServices; public static class BildbandFenster { [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }'
            }
            [void][BildbandFenster]::PostMessage([IntPtr]$ok.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)   # BM_CLICK
            $n++; continue
        }
        $p = $null
        if ($ok -and $ok.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); $n++; continue }
        # Notfalls den Fehlerdialog selbst schliessen (bricht nur diese eine Datei ab)
        $wp = $null
        if ($fehler.TryGetCurrentPattern([Windows.Automation.WindowPattern]::Pattern, [ref]$wp)) { $wp.Close(); $n++ }
    }
    return $n
}

# Wache im Hintergrund (eigener Runspace, weil der Haupt-Thread im blockierten CopyHere steckt):
# prueft alle 2 s und zaehlt in $Zaehler.n mit, wie viele Fehlerdialoge sie geschlossen hat.
function Starte-Dialogwache($Zaehler) {
    $rs = [runspacefactory]::CreateRunspace(); $rs.ApartmentState = 'STA'; $rs.Open()
    $ps = [powershell]::Create(); $ps.Runspace = $rs
    $funktion = ${function:Schliesse-Kopierfehler}.ToString()
    [void]$ps.AddScript({
        param($prozess, $zaehler, $funktion)
        Set-Item -Path 'function:Schliesse-Kopierfehler' -Value ([scriptblock]::Create($funktion))
        while ($true) {
            try { $zaehler.n += (Schliesse-Kopierfehler $prozess) } catch { }
            Start-Sleep -Seconds 2
        }
    }).AddArgument($PID).AddArgument($Zaehler).AddArgument($funktion)
    [void]$ps.BeginInvoke()
    return $ps
}
