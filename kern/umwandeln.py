"""Videos, die der Browser nicht abspielen kann (AVI, MPG, WMV …), mit ffmpeg in ein browsertaugliches MP4 umwandeln.

Das Ergebnis liegt im Cache (daten/video) – das Original im Album wird nur gelesen. Während der Umwandlung lässt sich
das Video schon abspielen: ffmpeg schreibt ein fragmentiertes MP4, das der Server mitliest und weiterreicht.
Ist es fertig, wird es (ohne neu zu rechnen) zu einem normalen MP4 umgepackt, in dem man auch spulen kann.
Es läuft immer nur eine Umwandlung; wer zum nächsten Video blättert, bricht die vorige ab.
"""
import os, re, glob, shutil, subprocess, threading, time
from . import db

# Formate, die kein Browser abspielt (gleiche Liste wie in web/vollbild.js)
NICHT_IM_BROWSER = {'.avi', '.mpg', '.mpeg', '.mpe', '.wmv', '.asf', '.3gp', '.3g2', '.flv', '.f4v', '.mts', '.m2ts', '.ts',
                    '.vob', '.divx', '.xvid', '.rm', '.rmvb', '.dv'}
# Halbbilder (TV, alte Kameras) glätten, nicht quadratische Pixel ausgleichen, höchstens 1280 Pixel breit
FILTER = "yadif=deint=interlaced,scale=trunc(iw*sar/2)*2:ih,setsar=1,scale='min(1280,iw)':-2"

_ffmpeg = None
def ffmpeg():
    """Pfad zu ffmpeg.exe oder None (BILDBAND_FFMPEG, PATH, winget-Installation)."""
    global _ffmpeg
    if _ffmpeg and os.path.isfile(_ffmpeg): return _ffmpeg
    kandidaten = [os.environ.get('BILDBAND_FFMPEG'), shutil.which('ffmpeg'),
                  os.path.join(os.environ.get('LOCALAPPDATA', ''), r'Microsoft\WinGet\Links\ffmpeg.exe')]
    kandidaten += sorted(glob.glob(os.path.join(os.environ.get('LOCALAPPDATA', ''), r'Microsoft\WinGet\Packages\*FFmpeg*\*\bin\ffmpeg.exe')))
    for k in kandidaten:
        if k and os.path.isfile(k): _ffmpeg = k; return k
    return None

def dauer_ermitteln(pfad):
    """Länge in Sekunden über ffprobe (liegt neben ffmpeg) oder None."""
    ff = ffmpeg()
    if not ff: return None
    probe = os.path.join(os.path.dirname(ff), 'ffprobe.exe')
    if not os.path.isfile(probe): probe = shutil.which('ffprobe')
    if not probe: return None
    try:
        r = subprocess.run([probe, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', pfad],
                           capture_output=True, text=True, timeout=30, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        return float(r.stdout.strip())
    except (OSError, ValueError, subprocess.SubprocessError):
        return None

def ziel_pfad(did):
    return os.path.join(db.DATEN, 'video', f'{did % 256:02x}', f'{did}.mp4')

def teil_pfad(did):
    return ziel_pfad(did) + '.part'

def fertig(did):
    if not os.path.isfile(ziel_pfad(did)): return False
    if os.path.exists(teil_pfad(did)):
        a = _auftrag   # Reste einer früheren Umwandlung wegräumen (nicht, solange gerade jemand mitliest)
        if not a or a.did != did or (a.ende and time.time() - getattr(a, 'ende_zeit', 0) > 60): _teil_weg(did)
    return True

def entfernen(did):
    """Umgewandelte Fassung löschen (nur Cache), z. B. wenn die Datei gelöscht wurde."""
    with _lock:
        if _auftrag and _auftrag.did == did: _auftrag.abbrechen()
    for p in (ziel_pfad(did), teil_pfad(did)):
        try: os.remove(p)
        except OSError: pass

class Auftrag:
    def __init__(self, did, quelle, dauer):
        self.did, self.quelle, self.dauer = did, quelle, dauer or 0
        self.prozent, self.fehler, self.ende, self.abgebrochen = 0, None, False, False
        self.proc = None

    def abbrechen(self):
        self.abgebrochen = True
        if self.proc and self.proc.poll() is None:
            try: self.proc.kill()
            except OSError: pass

    def laufen(self):
        ziel, teil = ziel_pfad(self.did), teil_pfad(self.did)
        os.makedirs(os.path.dirname(ziel), exist_ok=True)
        if self.dauer <= 0: self.dauer = dauer_ermitteln(self.quelle) or 0
        try:
            self.proc = subprocess.Popen(
                [ffmpeg(), '-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-i', self.quelle,
                 '-map', '0:v:0', '-map', '0:a:0?', '-vf', FILTER,
                 '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
                 '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
                 '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', teil,
                 '-progress', 'pipe:1', '-nostats'],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors='replace',
                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            for zeile in self.proc.stdout:
                m = re.match(r'out_time_us=(\d+)', zeile)
                if m and self.dauer > 0: self.prozent = min(99, int(int(m[1]) / 1e6 / self.dauer * 100))
            rc = self.proc.wait()
            if self.abgebrochen: raise RuntimeError('abgebrochen')
            if rc != 0 or not os.path.isfile(teil):
                raise RuntimeError((self.proc.stderr.read() or '').strip()[-300:] or f'ffmpeg-Fehler {rc}')
            # zum normalen MP4 umpacken (nur kopieren, nicht neu rechnen): Index vorn, damit man spulen kann
            tmp = ziel + '.tmp.mp4'
            r = subprocess.run([ffmpeg(), '-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-i', teil, '-c', 'copy',
                                '-movflags', '+faststart', tmp], capture_output=True, text=True, errors='replace',
                               creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            if r.returncode != 0: raise RuntimeError(r.stderr.strip()[-300:] or 'Umpacken fehlgeschlagen')
            os.replace(tmp, ziel)
            self.prozent = 100
        except Exception as e:
            self.fehler = 'abgebrochen' if self.abgebrochen else str(e)
            if not self.abgebrochen: print(f'Video {self.did} umwandeln: {e}', flush=True)
        finally:
            self.ende = True; self.ende_zeit = time.time()
            # Die Teildatei erst etwas später löschen: ein laufender Abruf liest sie evtl. noch zu Ende
            t = threading.Timer(30, lambda: _teil_weg(self.did)); t.daemon = True; t.start()

def _teil_weg(did):
    with _lock:
        if _auftrag and _auftrag.did == did and not _auftrag.ende: return
    for p in (teil_pfad(did), ziel_pfad(did) + '.tmp.mp4'):
        try: os.remove(p)
        except OSError: pass

_lock = threading.Lock()
_auftrag = None

def starten(did, quelle, dauer):
    """Umwandlung starten (falls nicht schon fertig oder am Laufen). Bricht eine andere laufende ab. Liefert den Auftrag."""
    global _auftrag
    with _lock:
        if _auftrag and _auftrag.did == did and (not _auftrag.ende or _auftrag.fehler is None): return _auftrag
        if _auftrag and not _auftrag.ende: _auftrag.abbrechen()
        _auftrag = Auftrag(did, quelle, dauer)
        threading.Thread(target=_auftrag.laufen, daemon=True).start()
        return _auftrag

def stand(did):
    """{'fertig', 'laeuft', 'prozent', 'fehler'} für eine Datei."""
    if fertig(did): return {'fertig': True, 'laeuft': False, 'prozent': 100, 'fehler': None}
    a = _auftrag
    if a and a.did == did:
        return {'fertig': False, 'laeuft': not a.ende, 'prozent': a.prozent, 'fehler': a.fehler}
    return {'fertig': False, 'laeuft': False, 'prozent': 0, 'fehler': None}

def mitlesen(did, schreiben, sitzung_aktiv=lambda: None):
    """Die wachsende Teildatei Stück für Stück weitergeben, bis die Umwandlung zu Ende ist."""
    a = _auftrag
    teil = teil_pfad(did)
    for _ in range(100):                      # bis zu 10 s warten, bis ffmpeg die Datei angelegt hat
        if os.path.isfile(teil) or (a and a.ende): break
        time.sleep(0.1)
    if not os.path.isfile(teil): return
    with open(teil, 'rb') as f:
        while True:
            b = f.read(1 << 18)
            if b: schreiben(b); sitzung_aktiv(); continue
            if not a or a.did != did or a.ende:
                rest = f.read()
                if rest: schreiben(rest)
                return
            time.sleep(0.2)
