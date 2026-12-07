// Vollbild: Blättern per Pfeiltasten, Knöpfen oder Wischen; Videos mit Steuerung; Infobereich; Löschen.
import { zustand, loeschen, postJson, meldung, medienUrl, medienGeaendert, herunterladen, teilen, teilenMoeglich } from './aktionen.js';
import { dublettenVergleich } from './dubletten.js';
import { tagDialog, tagChip, favoritSetzen } from './tags.js';
import { miniKarte } from './karte.js';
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
  if (d && d.t === 'bild') { const im = new Image(); im.src = medienUrl('anzeige', d.id); }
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
    // Position (GPS): Koordinaten als Link zur Karte; ohne Position steht das ausdrücklich da
    let ortBox = null;
    {
      const dt = document.createElement('dt'); dt.textContent = 'Position';
      const dd = document.createElement('dd');
      if (r.ort) {
        const [lat, lon] = r.ort;
        const grad = (w) => Math.abs(w).toLocaleString('de-DE', { minimumFractionDigits: 5, maximumFractionDigits: 5 }) + '°';
        const a = document.createElement('a'); a.className = 'link'; a.href = `#/karte/${r.id}`;
        a.textContent = `${grad(lat)} ${lat >= 0 ? 'N' : 'S'}, ${grad(lon)} ${lon >= 0 ? 'O' : 'W'}`;
        a.title = 'Auf der Karte zeigen'; a.addEventListener('click', schliessen);
        dd.append(a);
        ortBox = document.createElement('a'); ortBox.className = 'mini-karte-link'; ortBox.href = `#/karte/${r.id}`;
        ortBox.title = 'Auf der Karte zeigen (mit allen Bildern in der Nähe)';
        const unter = document.createElement('span'); unter.className = 'mini-karte-text'; unter.textContent = '🗺 Auf der Karte zeigen';
        ortBox.append(miniKarte(lat, lon), unter);
        ortBox.addEventListener('click', schliessen);
      } else {
        dd.textContent = 'keine Angabe im Bild'; dd.className = 'leise';
      }
      dl.append(dt, dd);
    }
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
    // Favorit gut sichtbar neben den Tags (zusätzlich zum Herz oben und Taste F)
    infoFav = document.createElement('button'); infoFav.type = 'button'; infoFav.className = 'knopf klein vb-info-fav';
    infoFav.addEventListener('click', favoritAktuelles);
    const knoepfe = document.createElement('div'); knoepfe.className = 'vb-tagknoepfe';
    knoepfe.append(tagKnopf, infoFav);
    tagBox.append(chips, knoepfe);
    if ((d.f === 1) !== !!r.favorit) d.f = r.favorit ? 1 : 0;
    herzZeigen();
    info.replaceChildren(...[dl, ortBox, tagBox, ordnerLink, document.createElement('br'), orig].filter(Boolean));
    // Weitere Aktionen: drehen (nur JPEG, ändert nur die gespeicherte Ausrichtung), herunterladen, teilen
    const aktionen = document.createElement('div'); aktionen.className = 'vb-aktionen';
    const knopf = (text, titel, aktion) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'knopf klein';
      b.textContent = text; b.title = titel; b.addEventListener('click', aktion); aktionen.append(b); return b; };
    if (zustand.loeschenErlaubt && d.t === 'bild' && /\.jpe?g$/i.test(d.n)) {
      knopf('⟲', 'Nach links drehen', () => drehen('links')).setAttribute('aria-label', 'Nach links drehen');
      knopf('⟳', 'Nach rechts drehen (R)', () => drehen('rechts')).setAttribute('aria-label', 'Nach rechts drehen');
    }
    if (zustand.loeschenErlaubt && ordnerWahl) knopf('↦ Verschieben …', 'In einen anderen Ordner verschieben (V)', verschiebeAktuelles);
    if (d.t === 'bild') knopf('🔁 Ähnliche Bilder', 'Optisch ähnliche Bilder im ganzen Album suchen (A)', aehnlicheZeigen);
    knopf(teilenMoeglich() ? '⇪ Teilen' : '⬇ Herunterladen', teilenMoeglich() ? 'Über das Teilen-Menü weitergeben' : 'Original herunterladen',
      () => (teilenMoeglich() ? teilen : herunterladen)([d]));
    info.append(aktionen);
    if (zustand.loeschenErlaubt) {
      const weg = document.createElement('button'); weg.type = 'button'; weg.className = 'link-knopf gefahr';
      weg.textContent = '🗑 In den Papierkorb'; weg.addEventListener('click', loeschAktuelles);
      info.append(weg);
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
  if (BROWSER_BILD.test(d.n) && !img.src.includes(`/original/${d.id}`)) {
    img.addEventListener('load', mitte, { once: true });
    img.src = medienUrl('original', d.id);   // volle Auflösung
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
    img.alt = d.n; img.src = medienUrl('anzeige', d.id); img.draggable = false;
    buehne.append(img);
  }
  leiste.textContent = `${pos + 1} / ${liste.length} · ${datumText(d.d)} · ${d.n}` + (schau ? ` · Diashow ${takt} s` : '');
  herzZeigen();
  vorladen(pos + 1); vorladen(pos - 1);
  zeigeInfo();
  if (schau) schauPlanen();
}

function blaettern(schritt) {
  const neu = pos + schritt;
  if (neu < 0 || neu >= liste.length) return;
  pos = neu; zeige();
}

// ---------- Diashow: Bilder wechseln von selbst (Videos werden übersprungen), am Ende geht es von vorn los ----------
const TAKTE = [3, 5, 8, 15];
let schau = null;
let takt = (() => { try { return +localStorage.getItem('bildband.takt') || 5; } catch { return 5; } })();
const schauKnopf = document.getElementById('vb-diashow');
const taktKnopf = document.getElementById('vb-takt');
function naechstesBild() {
  for (let i = 1; i <= liste.length; i++) { const j = (pos + i) % liste.length; if (liste[j].t === 'bild') return j; }
  return -1;
}
function schauPlanen() {
  clearTimeout(schau);
  schau = setTimeout(() => {
    if (vb.hidden) return schauStopp();
    const j = naechstesBild();
    if (j < 0 || j === pos) return schauStopp();
    pos = j; zeige();
  }, takt * 1000);
}
function schauStart() {
  if (!liste.some((d) => d.t === 'bild')) return;
  if (liste[pos].t !== 'bild') { const j = naechstesBild(); if (j >= 0) pos = j; }
  schau = -1; zeige();   // zeige() plant den nächsten Wechsel
  schauKnopf.textContent = '⏸'; schauKnopf.setAttribute('aria-pressed', 'true'); schauKnopf.title = 'Diashow anhalten (Leertaste)';
  taktKnopf.hidden = false; taktKnopf.textContent = `${takt} s`;
  document.documentElement.requestFullscreen?.().catch(() => {});
}
function schauStopp() {
  clearTimeout(schau); schau = null;
  schauKnopf.textContent = '▶'; schauKnopf.setAttribute('aria-pressed', 'false'); schauKnopf.title = 'Diashow (Leertaste)';
  taktKnopf.hidden = true;
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  if (!vb.hidden && liste[pos]) leiste.textContent = leiste.textContent.replace(/ · Diashow \d+ s$/, '');
}
schauKnopf.addEventListener('click', () => (schau ? schauStopp() : schauStart()));
taktKnopf.addEventListener('click', () => {
  takt = TAKTE[(TAKTE.indexOf(takt) + 1) % TAKTE.length] || 5;
  try { localStorage.setItem('bildband.takt', String(takt)); } catch { /* privat */ }
  taktKnopf.textContent = `${takt} s`; leiste.textContent = leiste.textContent.replace(/Diashow \d+ s$/, `Diashow ${takt} s`);
  schauPlanen();
});

// ---------- Drehen (nur JPEG: es ändert sich nur die gespeicherte Ausrichtung, die Bilddaten bleiben unverändert) ----------
async function drehen(richtung) {
  const d = liste[pos];
  if (!d || !zustand.loeschenErlaubt || d.t !== 'bild') return;
  if (!/\.jpe?g$/i.test(d.n)) { meldung('Drehen geht nur bei JPEG-Bildern.'); return; }
  try { await postJson('/api/drehen', { id: d.id, richtung }); }
  catch (e) { alert(e.message); return; }
  medienGeaendert(d.id); geaendert = true;
  if (liste[pos] === d) { const img = buehne.querySelector('img'); if (img) img.src = medienUrl('anzeige', d.id); }
}

function schliessen() {
  if (schau) schauStopp();
  buehne.replaceChildren();          // Video stoppen
  vb.hidden = true;
  document.body.style.overflow = '';
  if (location.hash.endsWith('#bild')) history.back();
  if (zuvorFokus && zuvorFokus.isConnected) zuvorFokus.focus({ preventScroll: true });
  if (geaendert) { geaendert = false; document.dispatchEvent(new Event('bildband:geaendert')); }   // Ansicht neu laden
}

let geaendert = false;
export function oeffneVollbild(dateien, index, { diashow = false } = {}) {
  liste = dateien.slice(); pos = index; zuvorFokus = document.activeElement; geaendert = false;
  vb.hidden = false; document.body.style.overflow = 'hidden';
  loeschKnopf.hidden = !zustand.loeschenErlaubt;
  if (diashow) schauStart(); else zeige();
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

// Aktuelles Bild in einen anderen Ordner verschieben. Die Ordnerwahl kommt aus app.js (setzeOrdnerWahl), um einen Kreisimport zu vermeiden.
// In einer Ordneransicht verlässt das Bild damit den Ordner: dann gleich das nächste zeigen (bequem beim Einsortieren).
let ordnerWahl = null;
export function setzeOrdnerWahl(fn) { ordnerWahl = fn; }
async function verschiebeAktuelles() {
  const d = liste[pos];
  if (!d || !zustand.loeschenErlaubt || !ordnerWahl) return;
  const ziel = await ordnerWahl(`„${d.n}“ verschieben nach …`, () => true);
  if (ziel == null || liste[pos] !== d) return;
  try {
    const e = await postJson('/api/dateien/verschieben', { ids: [d.id], ziel });
    if (e.fehler.length) { alert(`Nicht verschoben:\n\n${e.fehler[0]}`); return; }
    if (!e.ok) { meldung('Das Bild liegt schon in diesem Ordner.'); return; }
    geaendert = true;
    meldung(`Verschoben nach „${ziel || 'Album'}“.`);
    if (location.hash.startsWith('#/ordner/')) {   // aus diesem Ordner heraus: weiter mit dem nächsten Bild
      buehne.replaceChildren();
      liste.splice(pos, 1);
      if (!liste.length) { schliessen(); return; }
      if (pos >= liste.length) pos = liste.length - 1;
      zeige();
    } else zeigeInfo();   // z. B. Suche oder Zeitleiste: Bild bleibt, die Infos zeigen den neuen Ordner
  } catch (err) { alert(err.message); }
}

// Favorit (Herz) und Tags des aktuellen Bildes
const herz = document.getElementById('vb-favorit');
let infoFav = null;   // Favorit-Knopf im Info-Bereich (wird mit den Infos neu gebaut)
function herzZeigen() {
  const an = liste[pos] && liste[pos].f === 1;
  herz.textContent = an ? '♥' : '♡'; herz.classList.toggle('an', an); herz.setAttribute('aria-pressed', an);
  if (infoFav) {
    infoFav.textContent = an ? '♥ Favorit' : '♡ Als Favorit';
    infoFav.classList.toggle('an', an); infoFav.setAttribute('aria-pressed', an);
    infoFav.title = an ? 'Ist Favorit – antippen entfernt das Herz (F)' : 'Als Favorit markieren (F)';
  }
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
// Ähnliche Bilder zum aktuellen Bild: eigene Ansicht, das Vollbild schließt dafür
// Rückweg: „Zurück“ aus den ähnlichen Bildern öffnet wieder das Vollbild, aus dem die Suche kam (auch über mehrere Stufen)
const rueckwege = [];   // [{hash, liste, pos, info}]
export function rueckwegMoeglich() { return rueckwege.length > 0 && location.hash.startsWith('#/aehnlich/'); }
/** Von app.js nach jedem Ansichtswechsel aufgerufen. */
export function vollbildRueckweg() {
  const h = location.hash;
  const oben = rueckwege[rueckwege.length - 1];
  if (oben && oben.hash === h) {
    rueckwege.pop();
    info.hidden = oben.info;
    oeffneVollbild(oben.liste, Math.min(oben.pos, oben.liste.length - 1));
  } else if (!h.startsWith('#/aehnlich/')) rueckwege.length = 0;   // anderswohin gewechselt: Rückwege verfallen
}
function aehnlicheZeigen() {
  const d = liste[pos]; if (!d || d.t !== 'bild') return;
  const merken = { hash: location.hash || '#/ordner/', liste: liste.slice(), pos, info: info.hidden };
  schliessen();
  rueckwege.push(merken);
  const ziel = `#/aehnlich/${d.id}`;
  if (location.hash === ziel) window.dispatchEvent(new HashChangeEvent('hashchange'));   // schon hier: neu suchen
  else location.hash = ziel;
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
  else if (e.key === ' ' && !e.target.closest?.('button, a, input')) { e.preventDefault(); schau ? schauStopp() : schauStart(); }
  else if (e.key === 'r') drehen('rechts');
  else if (e.key === 'v') { e.preventDefault(); verschiebeAktuelles(); }
  else if (e.key === 'a') { e.preventDefault(); aehnlicheZeigen(); }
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
