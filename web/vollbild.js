// Vollbild: Blättern per Pfeiltasten, Knöpfen oder Wischen; Videos mit Steuerung; Infobereich; Löschen.
import { zustand, loeschen } from './aktionen.js';
import { dublettenVergleich } from './dubletten.js';
import { tagDialog, tagChip, favoritSetzen } from './tags.js';
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const vb = document.getElementById('vollbild');
const buehne = document.getElementById('vb-buehne');
const leiste = document.getElementById('vb-leiste');
const info = document.getElementById('vb-info');
let liste = [], pos = 0, zuvorFokus = null;

function datumText(d) {
  if (!d) return 'ohne Datum';
  const [j, m, t] = [d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10)];
  const zeit = d.slice(11, 16);
  return `${t}. ${MONATE[m - 1]} ${j}` + (zeit && zeit !== '00:00' ? `, ${zeit} Uhr` : '');
}

function vorladen(i) {
  const d = liste[i];
  if (d && d.t === 'bild') { const im = new Image(); im.src = `/anzeige/${d.id}`; }
}

const ordnerHref = (o) => '#/ordner/' + (o || '').split('\\').map(encodeURIComponent).join('/');

// „Auch gespeichert in“: weitere Speicherorte desselben Inhalts
function dublettenListe(orte, alle = false) {
  const box = document.createElement('section'); box.className = 'vb-dubletten';
  const h = document.createElement('h3'); h.textContent = `Dublette – auch gespeichert in (${orte.length}):`;
  const ul = document.createElement('ul');
  const zeigen = !alle && orte.length > 6 ? orte.slice(0, 5) : orte;
  for (const o of zeigen) {
    const li = document.createElement('li');
    const pfad = (o.ordner ? o.ordner + '\\' : '') + o.name;
    if (o.archiv) {
      li.textContent = pfad; li.className = 'archiv'; li.title = 'liegt im Archiv (wird nicht im Album angezeigt)';
    } else {
      const a = document.createElement('a'); a.className = 'link'; a.textContent = pfad; a.href = ordnerHref(o.ordner);
      a.addEventListener('click', schliessen); li.append(a);
    }
    ul.append(li);
  }
  if (zeigen.length < orte.length) {
    const li = document.createElement('li'); const b = document.createElement('button');
    b.type = 'button'; b.className = 'link-knopf'; b.textContent = `+ ${orte.length - zeigen.length} weitere anzeigen`;
    b.addEventListener('click', () => box.replaceWith(dublettenListe(orte, true)));
    li.append(b); ul.append(li);
  }
  const vergleich = document.createElement('button');
  vergleich.type = 'button'; vergleich.className = 'knopf klein'; vergleich.textContent = 'Kopien vergleichen und löschen …';
  vergleich.addEventListener('click', () => dublettenVergleich(liste[pos].id, { nachher: () => {
    geaendert = true;
    // Ist das angezeigte Bild selbst gelöscht worden, aus der Liste nehmen
    fetch(`/api/datei/${liste[pos].id}`).then((r) => { if (!r.ok) { liste.splice(pos, 1); if (!liste.length) schliessen(); else { pos = Math.min(pos, liste.length - 1); zeige(); } } else zeigeInfo(); });
  } }));
  box.append(h, vergleich, ul);
  return box;
}

async function zeigeInfo() {
  if (info.hidden) return;
  const d = liste[pos];
  info.replaceChildren(document.createTextNode('…'));
  try {
    const r = await (await fetch(`/api/datei/${d.id}`)).json();
    if (liste[pos] !== d) return;
    const dl = document.createElement('dl');
    const zeile = (k, v) => { if (!v) return; const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); };
    zeile('Datei', r.name); zeile('Datum', datumText(r.datum)); zeile('Ordner', r.ordner || 'Album');
    zeile('Kamera', r.kamera); zeile('Größe', r.groesse >= 1e6 ? (r.groesse / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' MB'
      : Math.max(1, Math.round(r.groesse / 1e3)).toLocaleString('de-DE') + ' KB');
    if (r.dubletten === null) zeile('Dubletten', 'wird noch geprüft …');
    const ordnerLink = document.createElement('a'); ordnerLink.className = 'link'; ordnerLink.textContent = 'Zum Ordner';
    ordnerLink.href = ordnerHref(r.ordner);
    ordnerLink.addEventListener('click', schliessen);
    const orig = document.createElement('a'); orig.className = 'link'; orig.textContent = 'Original öffnen';
    orig.href = `/original/${r.id}`; orig.target = '_blank'; orig.rel = 'noopener';
    // Tags dieser Datei
    const tagBox = document.createElement('section'); tagBox.className = 'vb-tagbox';
    const chips = document.createElement('div'); chips.className = 'tag-chips';
    for (const t of r.tags || []) chips.append(tagChip(t, { href: `#/tags/${t.id}` }));
    chips.querySelectorAll('a').forEach((a) => a.addEventListener('click', schliessen));
    const tagKnopf = document.createElement('button'); tagKnopf.type = 'button'; tagKnopf.className = 'knopf klein';
    tagKnopf.textContent = (r.tags || []).length ? '🏷 Tags ändern …' : '🏷 Tags vergeben …';
    tagKnopf.addEventListener('click', tagsAktuelles);
    tagBox.append(chips, tagKnopf);
    if ((d.f === 1) !== !!r.favorit) { d.f = r.favorit ? 1 : 0; herzZeigen(); }
    info.replaceChildren(dl, tagBox, ordnerLink, document.createElement('br'), orig);
    if (zustand.loeschenErlaubt) {
      const weg = document.createElement('button'); weg.type = 'button'; weg.className = 'link-knopf gefahr';
      weg.textContent = '🗑 In den Papierkorb'; weg.addEventListener('click', loeschAktuelles);
      info.append(document.createElement('br'), weg);
    }
    if (r.dubletten && r.dubletten.length) info.append(dublettenListe(r.dubletten));
  } catch { info.textContent = 'Infos nicht verfügbar.'; }
}

// Originalgröße (1:1): per Klick aufs Bild an/aus; das Bild lässt sich dann mit Maus oder Finger verschieben
const BROWSER_BILD = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
let original = false;
function originalUmschalten(e) {
  const img = buehne.querySelector('img');
  if (!img) return;
  // Klickpunkt merken (anteilig, vor dem Umschalten), damit nach dem Vergrößern dieselbe Stelle in der Mitte steht
  const r = img.getBoundingClientRect();
  original = !original;
  buehne.classList.toggle('original', original);
  if (!original) { buehne.scrollTo(0, 0); return; }
  const sichtbarB = Math.min(r.width, r.height * img.naturalWidth / img.naturalHeight) || r.width;
  const sichtbarH = sichtbarB * img.naturalHeight / img.naturalWidth || r.height;
  const fx = Math.min(1, Math.max(0, (e.clientX - (r.left + (r.width - sichtbarB) / 2)) / sichtbarB));
  const fy = Math.min(1, Math.max(0, (e.clientY - (r.top + (r.height - sichtbarH) / 2)) / sichtbarH));
  const d = liste[pos];
  const mitte = () => {
    buehne.scrollTo(fx * img.offsetWidth - buehne.clientWidth / 2, fy * img.offsetHeight - buehne.clientHeight / 2);
  };
  if (BROWSER_BILD.test(d.n) && !img.src.endsWith(`/original/${d.id}`)) {
    img.addEventListener('load', mitte, { once: true });
    img.src = `/original/${d.id}`;           // volle Auflösung
  }
  mitte();
}

// Videoformate, die kein Browser abspielt (alte Kameras, Fernsehaufnahmen …)
const NICHT_IM_BROWSER = /\.(avi|mpe?g|mpe|wmv|asf|3gp|3g2|flv|f4v|mts|m2ts|ts|vob|divx|xvid|rm|rmvb|dv)$/i;
const HINWEISE = {
  format: (e) => `Videos im Format ${e} kann der Browser nicht abspielen.`,
  fehler: () => 'Dieses Video kann der Browser nicht abspielen (Format oder Codec wird nicht unterstützt).',
  bild: () => 'Der Browser spielt bei diesem Video nur den Ton – das Bildformat (z. B. HEVC vom iPhone) kann er hier nicht darstellen.',
  langsam: () => 'Das Video lädt nicht?',
};

// Hinweis mit Ausweg: am PC im eigenen Videoplayer öffnen, sonst herunterladen.
// Bei „langsam“/„bild“ bleibt das Video stehen und der Hinweis erscheint nur als Leiste darüber.
function videoHinweis(d, art, video = null) {
  if (buehne.querySelector('.vb-video-hinweis')) return;
  const box = document.createElement('div');
  box.className = 'vb-video-hinweis' + (video ? ' leiste' : '');
  const p = document.createElement('p');
  p.textContent = HINWEISE[art]((d.n.match(/\.[^.]+$/) || [''])[0].slice(1).toUpperCase());
  box.append(p);
  const knoepfe = document.createElement('div'); knoepfe.className = 'knoepfe';
  if (zustand.lokal) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'knopf';
    b.textContent = '▶ Im Videoplayer des PCs öffnen';
    b.addEventListener('click', async () => {
      if (video) video.pause();
      try {
        const r = await fetch('/api/abspielen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: d.id }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).fehler || r.statusText);
        b.textContent = '✓ Wird im Videoplayer geöffnet';
      } catch (e) { alert(e.message); }
    });
    knoepfe.append(b);
  }
  const a = document.createElement('a'); a.className = 'knopf'; a.href = `/original/${d.id}`; a.download = d.n;
  a.textContent = '⭳ Herunterladen'; knoepfe.append(a);
  box.append(knoepfe);
  if (!video) {   // nicht abspielbar: Vorschaubild zeigen, darüber der Hinweis
    const img = document.createElement('img'); img.src = `/vorschau/${d.id}`; img.alt = d.n; img.className = 'vb-video-standbild';
    buehne.replaceChildren(img);
  }
  buehne.append(box);
}

function neuesVideo(d, src) {
  const v = document.createElement('video');
  v.src = src; v.controls = true; v.autoplay = true; v.playsInline = true; v.preload = 'metadata';
  v.poster = `/vorschau/${d.id}`;
  buehne.replaceChildren(v);
  return v;
}

// Normales Abspielen des Originals. Kann der Browser es doch nicht (z. B. HEVC ohne Decoder): umwandeln, sonst Hinweis.
function spieleVideo(d) {
  const v = neuesVideo(d, `/original/${d.id}`);
  const ausweichen = (art) => { if (!v.isConnected) return; if (zustand.ffmpeg) spieleUmgewandelt(d); else videoHinweis(d, art, art === 'bild' ? v : null); };
  v.addEventListener('error', () => ausweichen('fehler'));
  v.addEventListener('loadedmetadata', () => { if (!v.videoWidth && v.duration > 0) ausweichen('bild'); });
  setTimeout(() => { if (v.isConnected && v.readyState < 2 && !v.error) videoHinweis(d, 'langsam', v); }, 12000);
}

// Über ffmpeg umgewandelte Fassung abspielen. Beim ersten Mal läuft die Umwandlung noch – das Video startet trotzdem
// gleich; ist sie fertig, wird an derselben Stelle auf die fertige Datei gewechselt (dann geht auch Spulen).
async function spieleUmgewandelt(d) {
  const stand = async () => { try { return await (await fetch(`/api/video/${d.id}`, { cache: 'no-store' })).json(); } catch { return null; } };
  const s0 = await stand();
  if (liste[pos] !== d) return;                    // inzwischen weitergeblättert
  const v = neuesVideo(d, `/abspielbar/${d.id}`);
  if (s0?.fertig) return;
  const balken = document.createElement('div'); balken.className = 'vb-umwandeln';
  balken.textContent = 'Wird für den Browser umgewandelt …';
  buehne.append(balken);
  v.addEventListener('error', () => { if (v.isConnected && !v.dataset.wechsel) videoHinweis(d, 'fehler'); });
  const uhr = setInterval(async () => {
    if (!v.isConnected) { clearInterval(uhr); return; }
    const s = await stand();
    if (!s || !v.isConnected) return;
    if (s.fehler && s.fehler !== 'abgebrochen') { clearInterval(uhr); balken.remove(); videoHinweis(d, 'fehler', v); return; }
    if (s.fertig) {
      clearInterval(uhr); balken.remove();
      const t = v.currentTime, lief = !v.paused;
      v.dataset.wechsel = '1';
      v.addEventListener('loadedmetadata', () => { v.currentTime = t; if (lief) v.play().catch(() => {}); else v.pause(); delete v.dataset.wechsel; }, { once: true });
      v.src = `/abspielbar/${d.id}?fertig=1`;
      return;
    }
    balken.textContent = `Wird für den Browser umgewandelt … ${s.prozent} % – Spulen geht, sobald das fertig ist.`;
  }, 1500);
}

function zeige() {
  const d = liste[pos];
  original = false; buehne.classList.remove('original');
  buehne.replaceChildren();
  if (d.t === 'video') {
    if (!NICHT_IM_BROWSER.test(d.n)) spieleVideo(d);
    else if (zustand.ffmpeg) spieleUmgewandelt(d);
    else videoHinweis(d, 'format');
  } else {
    const img = document.createElement('img');
    img.alt = d.n; img.src = `/anzeige/${d.id}`; img.draggable = false;
    buehne.append(img);
  }
  leiste.textContent = `${pos + 1} / ${liste.length} · ${datumText(d.d)} · ${d.n}`;
  herzZeigen();
  vorladen(pos + 1); vorladen(pos - 1);
  zeigeInfo();
}

function blaettern(schritt) {
  const neu = pos + schritt;
  if (neu < 0 || neu >= liste.length) return;
  pos = neu; zeige();
}

function schliessen() {
  buehne.replaceChildren();          // Video stoppen
  vb.hidden = true;
  document.body.style.overflow = '';
  if (location.hash.endsWith('#bild')) history.back();
  if (zuvorFokus && zuvorFokus.isConnected) zuvorFokus.focus({ preventScroll: true });
  if (geaendert) { geaendert = false; document.dispatchEvent(new Event('bildband:geaendert')); }   // Ansicht neu laden
}

let geaendert = false;
export function oeffneVollbild(dateien, index) {
  liste = dateien.slice(); pos = index; zuvorFokus = document.activeElement; geaendert = false;
  vb.hidden = false; document.body.style.overflow = 'hidden';
  loeschKnopf.hidden = !zustand.loeschenErlaubt;
  zeige();
  document.getElementById('vb-zu').focus({ preventScroll: true });
}

// Aktuelles Bild in den Papierkorb; danach das nächste zeigen
const loeschKnopf = document.getElementById('vb-loeschen');
async function loeschAktuelles() {
  const d = liste[pos];
  if (!d || !zustand.loeschenErlaubt) return;
  const ok = await loeschen([d.id], `„${d.n}“`, { nachher: () => document.dispatchEvent(new Event('bildband:geaendert')) });
  if (!ok) return;
  geaendert = true;
  buehne.replaceChildren();
  liste.splice(pos, 1);
  if (!liste.length) { schliessen(); return; }
  if (pos >= liste.length) pos = liste.length - 1;
  zeige();
}
loeschKnopf.addEventListener('click', loeschAktuelles);

// Favorit (Herz) und Tags des aktuellen Bildes
const herz = document.getElementById('vb-favorit');
function herzZeigen() {
  const an = liste[pos] && liste[pos].f === 1;
  herz.textContent = an ? '♥' : '♡'; herz.classList.toggle('an', an); herz.setAttribute('aria-pressed', an);
}
async function favoritAktuelles() {
  const d = liste[pos]; if (!d) return;
  const an = d.f !== 1;
  if (await favoritSetzen([d.id], an)) { d.f = an ? 1 : 0; herzZeigen(); geaendert = true; }
}
async function tagsAktuelles() {
  const d = liste[pos]; if (!d) return;
  if (await tagDialog([d.id])) { geaendert = true; zeigeInfo(); }
}
herz.addEventListener('click', favoritAktuelles);
document.getElementById('vb-tags').addEventListener('click', tagsAktuelles);

document.getElementById('vb-zu').addEventListener('click', schliessen);
document.getElementById('vb-zurueck').addEventListener('click', () => blaettern(-1));
document.getElementById('vb-weiter').addEventListener('click', () => blaettern(1));
document.getElementById('vb-info-knopf').addEventListener('click', () => { info.hidden = !info.hidden; zeigeInfo(); });

document.addEventListener('keydown', (e) => {
  if (vb.hidden || document.querySelector('dialog[open]')) return;   // offener Dialog (z. B. Tags) hat Vorrang
  if (e.key === 'f') favoritAktuelles();
  else if (e.key === 't') { e.preventDefault(); tagsAktuelles(); }
  else if (e.key === 'Escape') { e.preventDefault(); schliessen(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); blaettern(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); blaettern(-1); }
  else if (e.key === 'i') { info.hidden = !info.hidden; zeigeInfo(); }
  else if (e.key === 'Delete') { e.preventDefault(); loeschAktuelles(); }
});

// Wischen (Touch und Maus): waagerecht blättern, nach unten schließen
// In Originalgröße: Ziehen verschiebt das Bild statt zu blättern; ein Klick ohne Bewegung schaltet um.
let start = null;
buehne.addEventListener('pointerdown', (e) => {
  if (e.target.tagName === 'VIDEO') return;
  start = { x: e.clientX, y: e.clientY, t: Date.now(), sl: buehne.scrollLeft, st: buehne.scrollTop };
});
buehne.addEventListener('pointermove', (e) => {
  if (!start || !original) return;
  buehne.scrollLeft = start.sl - (e.clientX - start.x);
  buehne.scrollTop = start.st - (e.clientY - start.y);
});
buehne.addEventListener('pointerup', (e) => {
  if (!start) return;
  const dx = e.clientX - start.x, dy = e.clientY - start.y; start = null;
  const klick = Math.abs(dx) < 8 && Math.abs(dy) < 8;
  if (klick) { if (e.target.tagName === 'IMG' && !e.target.classList.contains('vb-video-standbild')) originalUmschalten(e); return; }
  if (original) return;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) blaettern(dx < 0 ? 1 : -1);
  else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) schliessen();
});
buehne.addEventListener('pointercancel', () => { start = null; });
