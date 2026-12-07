// Bildband – Oberfläche: Ordner, Zeitleiste, Bildraster. Navigation über die Adresse (#/...).
import { oeffneVollbild, setzeOrdnerWahl, vollbildRueckweg, rueckwegMoeglich } from './vollbild.js';
import { zustand, loeschen, wiederherstellen, postJson, meldung, medienUrl, herunterladen, teilen, teilenMoeglich } from './aktionen.js';
import { zeigeKarte } from './karte.js';
import { zeigeAehnlich } from './aehnlich.js';
import { dublettenVergleich } from './dubletten.js';
import { tagDialog, tagChip, favoritSetzen, alleTags } from './tags.js';
import { zeigeImport } from './import.js';
import { groessenSchalter } from './groesse.js';
import { zeigeSicherung } from './sicherung.js';

const inhalt = document.getElementById('inhalt');
const pfadNav = document.getElementById('pfad');
const statusEl = document.getElementById('status');
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const BLOCK = 240;   // so viele Kacheln werden auf einmal angehängt

async function holeJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).fehler || r.statusText);
  return r.json();
}

function el(tag, attrs = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kinder) if (k != null) e.append(k);
  return e;
}

const zahl = (n) => n.toLocaleString('de-DE');
const anzahlText = (n) => `${zahl(n)} ${n === 1 ? 'Datei' : 'Dateien'}`;
const kodiere = (pfad) => pfad.split('\\').map(encodeURIComponent).join('/');
const dekodiere = (s) => s.split('/').filter(Boolean).map(decodeURIComponent).join('\\');

// Zurück / Vor (wie im Browser) und eine Ebene hoch – vor der Pfadleiste
function navKnoepfe(teile) {
  const nav = window.navigation;   // wo vorhanden, sagt die Navigation-API, ob es zurück/vor geht
  const knopf = (text, titel, aktion, aus) => el('button', { type: 'button', class: 'pfad-knopf', text, title: titel, 'aria-label': titel,
    disabled: aus, onclick: aktion });
  const hoch = teile.length > 1 ? teile[teile.length - 2] : null;
  return el('span', { class: 'pfad-knoepfe' },
    knopf('←', 'Zurück (Alt + ←)', () => history.back(), nav ? !nav.canGoBack : history.length < 2),
    knopf('→', 'Vor (Alt + →)', () => history.forward(), nav ? !nav.canGoForward : false),
    knopf('↑', hoch ? `Eine Ebene hoch: ${hoch.name}` : 'Eine Ebene hoch', () => { if (hoch?.href) location.hash = hoch.href; }, !hoch?.href));
}

function setzePfad(teile) {
  pfadNav.replaceChildren(navKnoepfe(teile));
  teile.forEach((t, i) => {
    if (i > 0) pfadNav.append(el('span', { class: 'trenner', 'aria-hidden': 'true', text: '›' }));
    pfadNav.append(i === teile.length - 1 ? el('span', { class: 'aktuell', text: t.name }) : el('a', { href: t.href, text: t.name }));
  });
}

function setzeReiter(name) {
  document.querySelectorAll('.reiter a').forEach((a) => a.classList.toggle('aktiv', a.dataset.reiter === name));
  // Schmales Handy: aktiven Reiter in den sichtbaren Bereich schieben (die Reiterleiste ist dort seitlich verschiebbar)
  const aktiv = document.querySelector('.reiter a.aktiv'), leiste = aktiv?.parentElement;
  if (aktiv && leiste.scrollWidth > leiste.clientWidth) {
    const l = aktiv.offsetLeft - leiste.offsetLeft;
    if (l < leiste.scrollLeft || l + aktiv.offsetWidth > leiste.scrollLeft + leiste.clientWidth) leiste.scrollLeft = l - 8;
  }
}

// Vorschaubild; schlägt das erste Laden fehl (z. B. während der Erzeugung), wird es einmal neu versucht
function vorschauBildUrl(url, alt) {
  const img = el('img', { src: url, alt, loading: 'lazy', decoding: 'async', draggable: 'false' });
  img.addEventListener('load', () => img.classList.add('da'), { once: true });
  img.addEventListener('error', () => {
    if (img.dataset.versuch) { img.classList.add('da'); return; }
    img.dataset.versuch = '1';
    setTimeout(() => { img.src = url + '?neu=1'; }, 800);
  });
  return img;
}
const vorschauBild = (id, alt) => vorschauBildUrl(medienUrl('vorschau', id), alt);

function karte(href, name, unterzeile, titelId, symbol = '📁') {
  const bild = titelId
    ? vorschauBild(titelId, '')
    : el('span', { class: 'symbol', 'aria-hidden': 'true', text: symbol });
  return el('a', { class: 'karte', href },
    el('div', { class: 'bild' }, bild),
    el('div', { class: 'text' }, el('div', { class: 'name', text: name, title: name }), el('div', { class: 'zahl', text: unterzeile })));
}

// ---------- Auswahl (mehrere Dateien markieren) ----------
const auswahl = { aktiv: false, ids: new Set(), aktion: null };
const auswahlLeiste = document.getElementById('auswahl');
const auswahlText = document.getElementById('auswahl-text');
const auswahlAktion = document.getElementById('auswahl-aktion');

const bekannt = new Map();   // id -> Datei-Angaben aller angezeigten Kacheln (z. B. Name fürs Herunterladen)
const auswahlLaden = document.getElementById('auswahl-laden');
auswahlLaden.addEventListener('click', () => {
  const dateien = [...auswahl.ids].map((id) => bekannt.get(id) || { id, n: '' });
  if (!dateien.length) return;
  if (dateien.length > 1 && !(teilenMoeglich() && dateien.length <= 20)) meldung(`${anzahlText(dateien.length)} werden als ZIP-Datei heruntergeladen …`);
  (teilenMoeglich() ? teilen : herunterladen)(dateien);
});
const auswahlTags = document.getElementById('auswahl-tags');
const auswahlFav = document.getElementById('auswahl-fav');
const auswahlVerschieben = document.getElementById('auswahl-verschieben');
// Markierte Dateien in einen anderen Ordner verschieben (z. B. aus „Import“ einsortieren)
auswahlVerschieben.addEventListener('click', async () => {
  const ids = [...auswahl.ids];
  if (!ids.length) return;
  const ziel = await ordnerWaehlen(`${anzahlText(ids.length)} verschieben nach …`, () => true);
  if (ziel == null) return;
  try {
    const e = await postJson('/api/dateien/verschieben', { ids, ziel });
    if (e.fehler.length) alert(`${e.fehler.length} Datei(en) konnten nicht verschoben werden:\n\n` + e.fehler.slice(0, 10).join('\n'));
    auswahlBeenden();
    // Danach gleich den Zielordner zeigen (auch einen eben neu angelegten); „Zurück“ führt zur vorigen Ansicht
    const vorher = location.hash;
    const leer = e.entfernt?.length ? ` Leer gewordener Ordner entfernt: ${e.entfernt.map((o) => `„${o.split('\\').pop()}“`).join(', ')}.` : '';
    const text = `${anzahlText(e.ok)} verschoben nach „${ziel || 'Album'}“.${leer}`;
    if (e.ok && vorher !== ordnerHref(ziel)) {
      location.hash = ordnerHref(ziel);
      meldung(text, { text: 'Zurück', aktion: () => { location.hash = vorher; } });   // war der alte Ordner leer, landet man eine Ebene höher
    } else {
      meldung(text); neuLaden();
    }
  } catch (e) { alert(e.message); }
});

// Markierte Dateien als Kopie in einen anderen Ordner legen; die Originale bleiben, wo sie sind
const auswahlKopieren = document.getElementById('auswahl-kopieren');
auswahlKopieren.addEventListener('click', async () => {
  const ids = [...auswahl.ids];
  if (!ids.length) return;
  const ziel = await ordnerWaehlen(`${anzahlText(ids.length)} kopieren nach …`, () => true);
  if (ziel == null) return;
  if (!confirm(`${anzahlText(ids.length)} nach „${ziel || 'Album'}“ kopieren?\n\nDie Originale bleiben, wo sie sind. ` +
    'Die Kopien belegen zusätzlichen Platz und erscheinen unter „Dubletten“. Tags und Favoriten gelten für Original und Kopie gemeinsam.')) return;
  // in kleinen Stapeln, damit man bei großen Videos den Fortschritt sieht
  let ok = 0, schon = 0; const fehler = [];
  auswahlKopieren.disabled = true;
  try {
    for (let i = 0; i < ids.length; i += 10) {
      meldung(`Wird kopiert … ${zahl(i)} von ${zahl(ids.length)}`);
      const e = await postJson('/api/dateien/kopieren', { ids: ids.slice(i, i + 10), ziel });
      ok += e.ok; schon += e.schon; fehler.push(...e.fehler);
    }
  } catch (e) { fehler.push(e.message); }
  auswahlKopieren.disabled = false;
  if (fehler.length) alert(`${fehler.length} Datei(en) konnten nicht kopiert werden:\n\n` + fehler.slice(0, 10).join('\n'));
  auswahlBeenden();
  const text = `${anzahlText(ok)} kopiert nach „${ziel || 'Album'}“.` + (schon ? ` ${anzahlText(schon)} lag${schon === 1 ? '' : 'en'} schon dort.` : '');
  const vorher = location.hash;
  if (ok && vorher !== ordnerHref(ziel)) {
    location.hash = ordnerHref(ziel);
    meldung(text, { text: 'Zurück', aktion: () => { location.hash = vorher; } });
  } else { meldung(text); neuLaden(); }
});

// Untere Leiste: In Ansichten mit Bildern (Ordner, Zeitleiste, Tags, Suche, Karte …) steht sie immer bereit –
// mit „Auswählen“ und „Alle (n) auswählen“. So liegen Auswählen, Alle und danach Tags/Favorit/… in einer Ebene.
const auswahlStart = document.getElementById('auswahl-start');
const auswahlEnde = document.getElementById('auswahl-ende');
const standardAktion = () => zustand.loeschenErlaubt ? loeschAktion : null;
function leisteBereit() {
  if (auswahl.aktiv) return;
  const moeglich = !!inhalt.querySelector('.auswahl-moeglich');
  document.body.classList.toggle('auswahl-bereit', moeglich);
  auswahlLeiste.hidden = !moeglich;
  if (!moeglich) return;
  auswahlStart.hidden = false; auswahlEnde.hidden = true;
  auswahlAktion.hidden = auswahlTags.hidden = auswahlFav.hidden = auswahlLaden.hidden = auswahlVerschieben.hidden = auswahlKopieren.hidden = true;
  auswahlZaehlen();
}
auswahlStart.addEventListener('click', () => auswahlStarten(standardAktion(), { mitTags: true }));

// aktion: Hauptknopf (z. B. Löschen; null = keiner); mitTags: zusätzlich „Tags …“ und „Favorit“ anbieten
function auswahlStarten(aktion, { mitTags = false } = {}) {
  auswahl.aktiv = true; auswahl.ids.clear(); auswahl.aktion = aktion;
  auswahlStart.hidden = true; auswahlEnde.hidden = false;
  auswahlAktion.hidden = !aktion;
  if (aktion) { auswahlAktion.textContent = aktion.text; auswahlAktion.className = 'knopf' + (aktion.gefahr ? ' gefahr' : ''); }
  auswahlTags.hidden = auswahlFav.hidden = auswahlLaden.hidden = !mitTags;
  auswahlLaden.textContent = teilenMoeglich() ? '⇪ Teilen' : '⬇ Herunterladen';
  auswahlVerschieben.hidden = auswahlKopieren.hidden = !(mitTags && zustand.loeschenErlaubt);
  document.body.classList.add('waehlen'); auswahlLeiste.hidden = false; auswahlZaehlen();
  document.querySelectorAll('.auswaehlen-knopf').forEach(auswaehlenKnopfSetzen);
}
function auswahlBeenden() {
  auswahl.aktiv = false; auswahl.ids.clear();
  document.body.classList.remove('waehlen'); auswahlLeiste.hidden = true;
  document.querySelectorAll('.kachel.gewaehlt').forEach((k) => k.classList.remove('gewaehlt'));
  document.querySelectorAll('.kachel[aria-pressed="true"]').forEach((k) => k.setAttribute('aria-pressed', 'false'));
  document.querySelectorAll('.auswaehlen-knopf').forEach(auswaehlenKnopfSetzen);
  leisteBereit();   // in Bild-Ansichten bleibt die Leiste mit „Auswählen“ stehen
}
function auswaehlenKnopfSetzen(k) {
  k.textContent = auswahl.aktiv ? 'Auswahl beenden' : 'Auswählen';
  k.setAttribute('aria-pressed', auswahl.aktiv);
  k.classList.toggle('aktiv', auswahl.aktiv);
}
// Alle Kacheln der aktuellen Ansicht (mit data-id); „Alle“ wählt sie aus, sind schon alle gewählt, heißt der Knopf „Keine“
const auswahlAlle = document.getElementById('auswahl-alle');
const sichtbareKacheln = () => [...inhalt.querySelectorAll('.kachel[data-id]')];
function auswahlZaehlen() {
  const n = auswahl.ids.size;
  const k = sichtbareKacheln();
  auswahlAlle.hidden = !k.length;
  if (!auswahl.aktiv) {   // Leiste in Bereitschaft
    auswahlText.textContent = 'Mehrere Bilder bearbeiten:';
    auswahlAlle.textContent = `Alle (${zahl(k.length)}) auswählen`;
    return;
  }
  auswahlText.textContent = `${zahl(n)} ausgewählt`;
  auswahlAktion.disabled = auswahlTags.disabled = auswahlFav.disabled = auswahlVerschieben.disabled = auswahlKopieren.disabled = auswahlLaden.disabled = n === 0;
  const alleGewaehlt = k.length > 0 && k.every((x) => auswahl.ids.has(+x.dataset.id));
  auswahlAlle.textContent = alleGewaehlt ? 'Keine' : `Alle (${zahl(k.length)})`;
}
auswahlAlle.addEventListener('click', () => {
  if (!auswahl.aktiv) auswahlStarten(standardAktion(), { mitTags: true });   // „Alle auswählen“ direkt aus der Bereitschaft
  const k = sichtbareKacheln();
  const an = !k.every((x) => auswahl.ids.has(+x.dataset.id));
  for (const x of k) {
    const id = +x.dataset.id;
    if (an) auswahl.ids.add(id); else auswahl.ids.delete(id);
    x.classList.toggle('gewaehlt', an); x.setAttribute('aria-pressed', an);
  }
  auswahlZaehlen();
});
function auswahlUmschalten(k, id) {
  if (auswahl.ids.has(id)) auswahl.ids.delete(id); else auswahl.ids.add(id);
  k.classList.toggle('gewaehlt', auswahl.ids.has(id)); k.setAttribute('aria-pressed', auswahl.ids.has(id));
  auswahlZaehlen();
}
document.getElementById('auswahl-ende').addEventListener('click', auswahlBeenden);
auswahlAktion.addEventListener('click', async () => {
  const ids = [...auswahl.ids];
  if (!ids.length) return;
  const erg = await auswahl.aktion.ausfuehren(ids);
  if (!erg) return;
  // Alles gelöscht und die Ansicht ist ein einfaches Raster: Kacheln nur herausnehmen, Auswahl bleibt offen (schnell, auch bei sehr großen Listen)
  const huelle = inhalt.querySelector('.raster-huelle');
  if (auswahl.aktion === loeschAktion && huelle?.entfernen && !erg.fehler?.length && inhalt.querySelectorAll('.raster-huelle').length === 1) {
    const rest = huelle.entfernen(ids);
    const z = inhalt.querySelector('.titelzeile .zahl[data-n]');
    if (z) { const n = Math.max(0, +z.dataset.n - ids.length); z.dataset.n = n; z.textContent = anzahlText(n); }
    auswahl.ids.clear(); auswahlZaehlen();
    if (!rest) { auswahlBeenden(); neuLaden(); }   // nichts mehr übrig: Ansicht normal neu zeigen
    return;
  }
  auswahlBeenden(); neuLaden();
});
const loeschAktion = {
  text: 'In den Papierkorb', gefahr: true,
  ausfuehren: (ids) => loeschen(ids, ids.length === 1 ? '1 Datei' : `${zahl(ids.length)} Dateien`, { nachher: neuLaden }),
};

// Auswahl bleibt offen: so lassen sich nacheinander Tags vergeben und Favoriten setzen
auswahlTags.addEventListener('click', async () => {
  const ids = [...auswahl.ids];
  if (ids.length && await tagDialog(ids)) neuLaden();
});
auswahlFav.addEventListener('click', async () => {
  const ids = [...auswahl.ids];
  if (!ids.length) return;
  // Sind schon alle gewählten Favoriten, wird das Herz entfernt, sonst gesetzt
  const alle = ids.every((id) => document.querySelector(`.kachel[data-id="${id}"] .herz`));
  if (await favoritSetzen(ids, !alle)) {
    meldung(alle ? `Favorit bei ${anzahlText(ids.length)} entfernt.` : `${anzahlText(ids.length)} als Favorit markiert.`);
    neuLaden();
  }
});

function auswaehlenKnopf() {
  // „Auswählen“ steht jetzt unten in der Leiste. Die Ansicht setzt nur eine unsichtbare Marke: hier lässt sich auswählen.
  queueMicrotask(leisteBereit);
  return el('span', { class: 'auswahl-moeglich', hidden: true });
}

// ---------- Kachel mit Video-Vorschau (Daumenkino) ----------
const dauerText = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };

function daumenkino(k, id) {
  let film = k.querySelector('.film'), schritt = 0, uhr = null;
  const start = () => {
    if (!film) { film = el('div', { class: 'film', 'aria-hidden': 'true' }); film.style.backgroundImage = `url(/daumenkino/${id})`; k.append(film); }
    film.hidden = false; schritt = 0;
    const weiter = () => { film.style.backgroundPositionX = `${(schritt % 8) * 100 / 7}%`; schritt++; };
    weiter(); clearInterval(uhr); uhr = setInterval(weiter, 450);
  };
  const stopp = () => { clearInterval(uhr); uhr = null; if (film) film.hidden = true; };
  return { start, stopp };
}

// Serien im aktuell gezeigten Ordner (Ergebnis von „Ähnliche Bilder finden“): id -> {nr, pos, n, beste, farbe}
const serienMarken = new Map();
let ordnerSerien = null;   // {pfad, serien}

function kachel(dateien, i, { klick } = {}) {
  const d = dateien[i];
  bekannt.set(d.id, d);
  let langGedrueckt = false;
  const k = el('button', { class: 'kachel', type: 'button', 'data-id': d.id, title: d.n + (d.x ? ' (Dublette)' : ''),
    onclick: (e) => {
      if (langGedrueckt) { langGedrueckt = false; return; }
      if (auswahl.aktiv) return auswahlUmschalten(k, d.id);
      if (e.target.closest('.dup')) return dublettenVergleich(d.id, { nachher: neuLaden });   // ⧉ angetippt: Kopien zeigen
      (klick || (() => oeffneVollbild(dateien, Math.max(0, dateien.indexOf(d)))))();   // Stelle neu suchen: Liste kann geschrumpft sein
    } },
    vorschauBild(d.id, d.n),
    d.t === 'video' ? el('span', { class: 'video', text: '▶ ' + (d.l ? dauerText(d.l) : 'Video') }) : null,
    d.f ? el('span', { class: 'herz', title: 'Favorit', text: '♥' }) : null,
    d.x ? el('span', { class: 'dup', title: 'Dublette – antippen zeigt, wo die Kopien liegen', text: '⧉' }) : null,
    el('span', { class: 'haken', 'aria-hidden': 'true', text: '✓' }));
  if (auswahl.aktiv && auswahl.ids.has(d.id)) k.classList.add('gewaehlt');
  const s = serienMarken.get(d.id);
  if (s) {
    k.classList.add('in-serie', s.farbe);
    k.append(el('span', { class: 'serie-marke' + (s.beste ? ' beste' : ''), text: `${s.beste ? '★ ' : ''}Serie ${s.nr} · ${s.pos}/${s.n}` }));
    k.title += s.beste ? '\nSchärfstes Bild der Serie (Vorschlag: behalten)' : '\nTeil einer Serie ähnlicher Bilder';
  }
  if (d.t === 'video') {
    const dk = daumenkino(k, d.id); let halten = null;
    k.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !auswahl.aktiv) dk.start(); });
    k.addEventListener('pointerleave', () => { clearTimeout(halten); dk.stopp(); });
    k.addEventListener('pointerdown', (e) => {   // am Handy: gedrückt halten zeigt die Vorschau
      if (e.pointerType === 'mouse' || auswahl.aktiv) return;
      halten = setTimeout(() => { langGedrueckt = true; dk.start(); }, 450);
    });
    k.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') { clearTimeout(halten); dk.stopp(); } });
    k.addEventListener('pointercancel', () => { clearTimeout(halten); dk.stopp(); });
    k.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  return k;
}

const mb = (b) => b >= 1e9 ? (b / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' GB'
  : b >= 1e6 ? (b / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' MB'
  : (b > 0 ? Math.max(1, Math.round(b / 1e3)) : 0).toLocaleString('de-DE') + ' KB';
const ordnerHref = (o) => '#/ordner/' + kodiere(o || '');

// Dubletten: Gruppen gleichen Inhalts mit allen Speicherorten, stückweise angezeigt
async function zeigeDubletten() {
  setzeReiter('dubletten');
  setzePfad([{ name: 'Dubletten' }]);
  const { gruppen, hash } = await holeJson('/api/dubletten');
  const doppelt = gruppen.reduce((s, g) => s + (g.groesse || 0) * (g.dateien.length + g.archiv.length - 1), 0);
  const imAlbum = gruppen.filter((g) => g.dateien.length > 1).length;
  const mitArchiv = gruppen.filter((g) => g.archiv.length).length;
  const kinder = [el('div', { class: 'titelzeile' }, el('h1', { text: 'Dubletten' }),
    el('span', { class: 'zahl', text: `${zahl(gruppen.length)} ${gruppen.length === 1 ? 'Gruppe' : 'Gruppen'} · ${mb(doppelt)} mehrfach belegt` }),
    el('span', { class: 'titel-knoepfe' },
      gruppen.length ? groessenSchalter() : null,
      zustand.loeschenErlaubt && imAlbum ? el('a', { class: 'knopf klein gefahr', href: '#/dubletten/aufraeumen', text: 'Im Album aufräumen …' }) : null,
      zustand.loeschenErlaubt && mitArchiv ? el('a', { class: 'knopf klein gefahr', href: '#/dubletten/archiv', text: 'Archiv-Kopien aufräumen …' }) : null,
      el('a', { class: 'knopf klein', href: '#/papierkorb', text: '🗑 Papierkorb' })))];
  if (gruppen.length) {
    const teile = [imAlbum
      ? `${zahl(imAlbum)} ${imAlbum === 1 ? 'Gruppe hat' : 'Gruppen haben'} mehrere Kopien im Album. Kreuze bei den Kopien, die bleiben sollen, „behalten“ an – auch mehrere – und tippe dann auf „Übrige … in den Papierkorb“. ` +
        '„Im Album aufräumen …“ erledigt das für alle Gruppen auf einmal (mit Vorschau).'
      : 'Jede Dublette liegt nur einmal im Album. Im Album gibt es nichts aufzuräumen.'];
    if (mitArchiv) teile.push(`${zahl(mitArchiv)} ${mitArchiv === 1 ? 'Gruppe hat' : 'Gruppen haben'} zusätzlich Kopien im Archiv (_Archiv\\Duplikate). ` +
      '„Archiv-Kopie löschen“ bzw. „Archiv-Kopien aufräumen …“ legt nur diese Kopien in den Papierkorb, die Datei im Album bleibt. ' +
      '„im Album löschen“ trifft dagegen die Datei im Album.');
    kinder.push(el('p', { class: 'hinweis klein', text: teile.join(' ') }));
  }
  if (hash.laeuft) {
    kinder.push(el('p', { class: 'hinweis klein', text: `Die Fingerabdrücke werden noch berechnet (${zahl(hash.fertig)} von ${zahl(hash.gesamt)} Dateien). ` +
      'Die Liste ist deshalb noch unvollständig.' }));
  }
  if (!gruppen.length) {
    kinder.push(el('p', { class: 'hinweis', text: hash.laeuft ? 'Bisher keine Dubletten gefunden.' : 'Keine Dubletten gefunden.' }));
    inhalt.replaceChildren(...kinder); return;
  }
  const liste = el('div', { class: 'gruppen' });
  let pos = 0;
  const mehrKnopf = el('button', { class: 'knopf', type: 'button', onclick: () => anhaengen() });
  const anhaengen = () => {
    const frag = document.createDocumentFragment();
    for (const ende = Math.min(gruppen.length, pos + 40); pos < ende; pos++) {
      const g = gruppen[pos], n = g.dateien.length + g.archiv.length;
      const mehrere = g.dateien.length > 1 && zustand.loeschenErlaubt;
      // Je Kopie im Album ein Häkchen „behalten“; die übrigen gehen per Knopf in den Papierkorb (mindestens eine bleibt immer)
      const behalten = new Set();
      const wegKnopf = mehrere ? el('button', { class: 'knopf klein gefahr', type: 'button', disabled: true, onclick: async () => {
        const weg = g.dateien.filter((x) => !behalten.has(x.id));
        if (!behalten.size || !weg.length) return;
        const pfad = (x) => (x.o ? x.o + '\\' : '') + x.n;
        const beschr = (weg.length === 1 ? 'Die nicht angehakte Kopie' : `Die ${weg.length} nicht angehakten Kopien`) +
          `\n\n${weg.map(pfad).join('\n')}\n\nBehalten ${behalten.size === 1 ? 'wird' : 'werden'}:\n` +
          `${g.dateien.filter((x) => behalten.has(x.id)).map(pfad).join('\n')}\n\n`;
        if (await loeschen(weg.map((x) => x.id), beschr, { nachher: neuLaden })) neuLaden();
      } }) : null;
      const wegZeigen = () => {
        const n2 = g.dateien.length - behalten.size;
        wegKnopf.disabled = !behalten.size || !n2;
        wegKnopf.textContent = !behalten.size ? 'Erst ankreuzen, was bleiben soll'
          : !n2 ? 'Alle behalten – nichts zu löschen' : `Übrige ${n2} in den Papierkorb`;
      };
      if (wegKnopf) wegZeigen();
      const orte = el('ul', { class: 'orte' },
        ...g.dateien.map((d) => el('li', { class: mehrere ? 'mit-knopf' : null },
          mehrere ? el('label', { class: 'behalten-wahl', title: 'Diese Kopie behalten' },
            el('input', { type: 'checkbox', onchange: (e) => { e.target.checked ? behalten.add(d.id) : behalten.delete(d.id); wegZeigen(); } }),
            'behalten') : null,
          el('a', { href: ordnerHref(d.o), text: (d.o ? d.o + '\\' : '') + d.n }))),
        ...g.archiv.slice(0, 3).map((a) => el('li', { class: 'archiv', title: 'liegt im Archiv (wird nicht im Album angezeigt)', text: a.r })));
      if (g.archiv.length > 3) {
        const rest = g.archiv.slice(3);
        const li = el('li', {}, el('button', { class: 'link-knopf', type: 'button', text: `+ ${zahl(rest.length)} weitere im Archiv anzeigen`,
          onclick: () => li.replaceWith(...rest.map((a) => el('li', { class: 'archiv', text: a.r }))) }));
        orte.append(li);
      }
      const albumText = g.dateien.map((d) => (d.o ? d.o + '\\' : '') + d.n).join('\n');
      const archivText = g.archiv.map((a) => a.r).join('\n');
      frag.append(el('section', { class: 'gruppe' },
        el('div', { class: 'gruppe-kopf' }, el('span', { text: `${n}× · je ${mb(g.groesse || 0)}` }),
          zustand.loeschenErlaubt ? el('span', { class: 'gruppe-aktionen' },
            g.archiv.length ? el('button', { class: 'link-knopf gefahr', type: 'button',
              text: g.archiv.length > 1 ? `${g.archiv.length} Archiv-Kopien löschen` : 'Archiv-Kopie löschen', onclick: async () => {
                const beschr = (g.archiv.length > 1 ? `Die ${g.archiv.length} Archiv-Kopien` : 'Die Archiv-Kopie') + `\n\n${archivText}\n\n` +
                  `Im Album bleibt:\n${albumText}\n\n`;
                if (await loeschen([], beschr, { archiv: g.archiv.map((a) => a.w), nurMitAlbum: true, nachher: neuLaden })) neuLaden();
              } }) : null,
            el('button', { class: 'link-knopf gefahr', type: 'button',
              text: g.dateien.length > 1 ? `alle ${g.dateien.length} im Album löschen` : 'im Album löschen', onclick: async () => {
                const beschr = (g.dateien.length > 1 ? `Alle ${g.dateien.length} Kopien im Album` : 'Die Datei im Album') + `\n\n${albumText}\n\n` +
                  (g.archiv.length ? `Danach liegt der Inhalt nur noch im Archiv (wird im Album nicht angezeigt):\n${archivText}\n\n` : '');
                if (await loeschen(g.dateien.map((d) => d.id), beschr, { nachher: neuLaden })) neuLaden();
              } }),
            g.archiv.length ? el('button', { class: 'link-knopf gefahr', type: 'button', text: `alles löschen (${n})`, onclick: async () => {
              // zusätzliche Ja/Nein-Abfrage: danach gibt es keine Kopie mehr, weder im Album noch im Archiv
              if (!await jaNein('Alle Kopien löschen?',
                `Alle ${n} Kopien dieses Inhalts kommen in den Papierkorb: ${g.dateien.length} im Album und ${g.archiv.length} im Archiv. ` +
                'Danach gibt es keine Kopie mehr, weder im Album noch im Archiv. Bis zum Leeren des Papierkorbs lässt sich alles wiederherstellen.',
                'Ja, alles löschen')) return;
              const beschr = `Alle ${n} Kopien\n\nIm Album:\n${albumText}\n\nIm Archiv:\n${archivText}\n\n`;
              if (await loeschen(g.dateien.map((d) => d.id), beschr, { archiv: g.archiv.map((a) => a.w), nachher: neuLaden })) neuLaden();
            } }) : null) : null),
        el('div', { class: 'gruppe-bilder' }, ...g.dateien.map((_, i) => kachel(g.dateien, i))),
        orte, wegKnopf ? el('div', { class: 'gruppe-weg' }, wegKnopf) : null));
    }
    liste.append(frag);
    mehrKnopf.textContent = `Weitere anzeigen (${zahl(gruppen.length - pos)})`;
    mehrKnopf.hidden = pos >= gruppen.length;
  };
  anhaengen();
  inhalt.replaceChildren(...kinder, liste, mehrKnopf);
}

// Bildraster mit stückweisem Nachladen (große Ordner bleiben flüssig)
function raster(dateien, { monatsKoepfe = false } = {}) {
  const r = el('div', { class: 'raster' });
  let pos = 0, letzterMonat = null;
  const fuehler = el('div', { class: 'mehr' });
  const anhaengen = () => {
    const frag = document.createDocumentFragment();
    for (const ende = Math.min(dateien.length, pos + BLOCK); pos < ende; pos++) {
      const d = dateien[pos], i = pos;
      if (monatsKoepfe) {
        const m = d.d ? d.d.slice(0, 7) : 'ohne';
        if (m !== letzterMonat) {
          letzterMonat = m;
          frag.append(el('div', { class: 'monatskopf', text: m === 'ohne' ? 'ohne Datum' : `${MONATE[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}` }));
        }
      }
      frag.append(kachel(dateien, i));
    }
    r.append(frag);
    if (pos >= dateien.length) beobachter.disconnect();
  };
  const beobachter = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) anhaengen(); }, { rootMargin: '1200px' });
  anhaengen();
  const huelle = el('div', { class: 'raster-huelle' }, r, fuehler);
  if (pos < dateien.length) beobachter.observe(fuehler);
  // Gelöschte Dateien an Ort und Stelle herausnehmen – ohne die ganze Ansicht neu aufzubauen (Scrollstand und Auswahl bleiben)
  huelle.entfernen = (ids) => {
    const weg = new Set(ids);
    for (let j = dateien.length - 1; j >= 0; j--) if (weg.has(dateien[j].id)) { dateien.splice(j, 1); if (j < pos) pos--; }
    for (const k of r.querySelectorAll('.kachel[data-id]')) if (weg.has(+k.dataset.id)) k.remove();
    for (const m of r.querySelectorAll('.monatskopf')) {   // leer gewordene Monatsüberschriften weg
      const n = m.nextElementSibling;
      if (!n || n.classList.contains('monatskopf')) m.remove();
    }
    return dateien.length;
  };
  return huelle;
}

function titel(text, n, ...knoepfe) {
  return el('div', { class: 'titelzeile' }, el('h1', { text }), n != null ? el('span', { class: 'zahl', 'data-n': n, text: anzahlText(n) }) : null,
    knoepfe.some(Boolean) ? el('span', { class: 'titel-knoepfe' }, ...knoepfe) : null);
}

// ---------- Ordner verwalten ----------
const elternVon = (p) => p.includes('\\') ? p.slice(0, p.lastIndexOf('\\')) : '';
const nameVon = (p) => p.slice(p.lastIndexOf('\\') + 1);

async function ordnerAktion(was, daten, erfolg) {
  try { const e = await postJson('/api/ordner/' + was, daten); erfolg(e); }
  catch (e) { alert(e.message); }
}

function neuerOrdner(eltern) {
  const name = prompt(`Name des neuen Ordners in „${eltern || 'Album'}“:`);
  if (name == null || !name.trim()) return;
  ordnerAktion('anlegen', { eltern, name }, () => { meldung(`Ordner „${name.trim()}“ angelegt.`); neuLaden(); });
}

function ordnerUmbenennen(pfad) {
  const name = prompt('Neuer Name für den Ordner:', nameVon(pfad));
  if (name == null || !name.trim() || name.trim() === nameVon(pfad)) return;
  ordnerAktion('verschieben', { pfad, ziel: elternVon(pfad), name }, (e) => { meldung('Ordner umbenannt.'); location.hash = ordnerHref(e.pfad); });
}

async function ordnerVerschieben(pfad) {
  const ziel = await ordnerWaehlen(`„${nameVon(pfad)}“ verschieben nach …`, (o) => o !== pfad && !o.startsWith(pfad + '\\'));
  if (ziel === elternVon(pfad)) return;   // liegt schon dort
  if (ziel == null) return;
  ordnerAktion('verschieben', { pfad, ziel }, (e) => { meldung(`Ordner verschoben nach „${ziel || 'Album'}“.`); location.hash = ordnerHref(e.pfad); });
}

function ordnerLoeschen(pfad, anzahl) {
  if (!confirm(`Ordner „${nameVon(pfad)}“${anzahl ? ` mit ${anzahlText(anzahl)}` : ''} in den Papierkorb verschieben?\n\n` +
    'Der ganze Ordner kommt nach „_Archiv\\Papierkorb“ im Album-Ordner und lässt sich in Bildband unter „Papierkorb“ wiederherstellen.')) return;
  ordnerAktion('loeschen', { pfad }, () => { meldung('Ordner in den Papierkorb verschoben.'); location.hash = ordnerHref(elternVon(pfad)); });
}

// Auswahldialog für einen Zielordner: Schritt für Schritt durch die Ordner (live von der Platte),
// „Hier auswählen“, „＋ Neuer Ordner hier“ und eine Suche nach Wörtern (z. B. „Bremen Weihnacht“).
// Import-Ziel „In diesen Ordner“ ist immer der zuletzt in der Ordneransicht geöffnete Ordner (bleibt über Neustarts).
// Was man in der Ordnerwahl (Verschieben, Kopieren …) ausgesucht hat, merkt sich die Wahl getrennt davon als Startpunkt.
const gemerkt = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
let letzterOrdner = gemerkt('bildband.ordner'), letzteWahl = gemerkt('bildband.wahl');
const merkeOrdner = (p) => { letzterOrdner = p; try { localStorage.setItem('bildband.ordner', p); } catch { /* privat */ } };
const merkeWahl = (p) => { letzteWahl = p; try { localStorage.setItem('bildband.wahl', p); } catch { /* privat */ } };
setzeOrdnerWahl((...a) => ordnerWaehlen(...a));   // „Verschieben …“ im Vollbild nutzt dieselbe Ordnerwahl
async function ordnerWaehlen(ueberschrift, erlaubt = () => true, { start } = {}) {
  let alle = null;   // für die Suche, wird erst bei Bedarf geladen
  return new Promise((fertig) => {
    let aktuell = start ?? (letzteWahl || letzterOrdner), ergebnis = null, stand = 0;
    const pfadLeiste = el('nav', { class: 'ow-pfad', 'aria-label': 'Ordnerpfad' });
    const suche = el('input', { type: 'search', placeholder: 'Suchen, z. B. Bremen Weihnacht', 'aria-label': 'Ordner suchen', enterkeyhint: 'search' });
    const liste = el('div', { class: 'dialog-liste ow-liste' });
    const hier = el('button', { class: 'knopf haupt', type: 'button', onclick: () => { ergebnis = aktuell; dlg.close(); } });
    const neu = el('button', { class: 'knopf', type: 'button', text: '＋ Neuer Ordner hier', onclick: async () => {
      const name = prompt(`Name des neuen Ordners in „${aktuell || 'Album'}“:`);
      if (name == null || !name.trim()) return;
      try { const e = await postJson('/api/ordner/anlegen', { eltern: aktuell, name }); meldung(`Ordner „${name.trim()}“ angelegt.`); oeffnen(e.pfad); }
      catch (e) { alert(e.message); }
    } });
    neu.hidden = !zustand.loeschenErlaubt;
    const dlg = el('dialog', { class: 'dialog ow' }, el('h2', { text: ueberschrift }), suche, pfadLeiste, liste,
      el('div', { class: 'dialog-knoepfe' }, neu, el('span', { class: 'ow-luecke' }),
        el('button', { class: 'knopf', type: 'button', text: 'Abbrechen', onclick: () => dlg.close() }), hier));

    const eintrag = (text, titel, aktion, mehr) => el('button', { type: 'button', class: 'dialog-eintrag ow-eintrag', title: titel, onclick: aktion },
      el('span', { class: 'ow-symbol', 'aria-hidden': 'true', text: '📁' }), el('span', { class: 'ow-name', text }),
      mehr ? el('span', { class: 'ow-mehr', text: mehr }) : null);

    async function oeffnen(pfad) {
      const meins = ++stand;
      aktuell = pfad; suche.value = '';
      const teile = pfad ? pfad.split('\\') : [];
      pfadLeiste.replaceChildren(...[{ n: 'Album', p: '' }, ...teile.map((t, i) => ({ n: t, p: teile.slice(0, i + 1).join('\\') }))]
        .flatMap((x, i, a) => [i ? el('span', { class: 'trenner', 'aria-hidden': 'true', text: '›' }) : null,
          i === a.length - 1 ? el('span', { class: 'aktuell', text: x.n }) : el('button', { type: 'button', class: 'link-knopf', text: x.n, onclick: () => oeffnen(x.p) })])
        .filter(Boolean));
      hier.textContent = `Hier auswählen: ${pfad ? nameVon(pfad) : 'Album'}`;
      hier.disabled = !erlaubt(pfad);
      liste.replaceChildren(el('p', { class: 'hinweis klein', text: 'Wird geladen …' }));
      let d;
      try { d = await holeJson('/api/unterordner?pfad=' + encodeURIComponent(pfad)); }
      catch (e) { if (pfad) return oeffnen(elternVon(pfad)); liste.replaceChildren(el('p', { class: 'hinweis', text: e.message })); return; }
      if (meins !== stand) return;
      const kinder = d.ordner.map((o) => eintrag(o.name, o.pfad, () => oeffnen(o.pfad), (o.anzahl ? zahl(o.anzahl) + ' ' : '') + '›'));
      if (pfad) kinder.unshift(el('button', { type: 'button', class: 'dialog-eintrag ow-eintrag ow-hoch', onclick: () => oeffnen(elternVon(pfad)) },
        el('span', { class: 'ow-symbol', 'aria-hidden': 'true', text: '↰' }), el('span', { class: 'ow-name', text: `zurück zu ${elternVon(pfad) ? nameVon(elternVon(pfad)) : 'Album'}` })));
      if (!d.ordner.length) kinder.push(el('p', { class: 'hinweis klein', text: 'Keine Unterordner. Mit „Hier auswählen“ nimmst du diesen Ordner.' }));
      liste.replaceChildren(...kinder);
    }

    suche.addEventListener('input', async () => {
      const woerter = suche.value.toLowerCase().split(/[\s\\/]+/).filter(Boolean);
      if (!woerter.length) return oeffnen(aktuell);
      stand++;
      alle ??= await holeJson('/api/ordnerliste');
      const treffer = alle.filter((o) => { const l = o.toLowerCase(); return woerter.every((w) => l.includes(w)); }).slice(0, 200);
      liste.replaceChildren(...(treffer.length
        ? treffer.map((o) => eintrag(o, o, () => oeffnen(o), '›'))
        : [el('p', { class: 'hinweis klein', text: 'Kein Ordner gefunden.' })]));
    });
    dlg.addEventListener('close', () => { if (ergebnis != null) merkeWahl(ergebnis); dlg.remove(); fertig(ergebnis); });
    document.body.append(dlg); oeffnen(aktuell); dlg.showModal();
  });
}

// Album-Ordner umstellen (nur am PC selbst): vorher prüfen, was im neuen Ordner liegt, dann Index neu abgleichen
async function albumOrdnerAendern() {
  const neu = prompt(`Aktueller Album-Ordner:\n${zustand.album || '(unbekannt)'}\n\nNeuer Album-Ordner (vollständiger Pfad, z. B. D:\\Meine Bilder):`, zustand.album || '');
  if (neu == null || !neu.trim()) return;
  let p;
  try { p = await holeJson('/api/album/pruefen?pfad=' + encodeURIComponent(neu.trim())); }
  catch (e) { alert(e.message); return; }
  if (p.fehler) { alert(p.fehler); return; }
  if (p.gleich) { meldung('Das ist schon der aktuelle Album-Ordner.'); return; }
  const medien = `${p.mindestens ? 'mindestens ' : ''}${zahl(p.medien)} ${p.medien === 1 ? 'Bild oder Video' : 'Bilder und Videos'}`;
  let urteil;
  if (!p.probe) urteil = 'Bildband kennt noch keine Dateien. Der Index wird neu aufgebaut.';
  else if (p.probe_gefunden / p.probe >= 0.9) urteil = `Das sieht nach demselben Album aus: ${zahl(p.probe_gefunden)} von ${zahl(p.probe)} geprüften bekannten Dateien liegen dort am selben Platz. Tags und Favoriten bleiben erhalten.`;
  else if (!p.medien) urteil = 'Der Ordner enthält keine Bilder oder Videos. Bildband lässt den Index dann unverändert, bis Dateien da sind (z. B. nach „Sicherung zurückspielen“).';
  else urteil = `Achtung: Nur ${zahl(p.probe_gefunden)} von ${zahl(p.probe)} geprüften bekannten Dateien liegen dort. Dateien, die fehlen, verschwinden aus der Ansicht. Ihre Tags und Favoriten bleiben gespeichert und kommen zurück, sobald die Dateien wieder im Album liegen.`;
  if (!confirm(`Neuer Album-Ordner:\n${p.pfad}\n\nDarin: ${medien}.\n\n${urteil}\n\nBildband schreibt dabei nichts in den Ordner. Umstellen?`)) return;
  try { await postJson('/api/album/setzen', { pfad: p.pfad }); }
  catch (e) { alert(e.message); return; }
  zustand.album = p.pfad; zustand.albumFehlt = false;
  meldung('Album-Ordner umgestellt. Der Index wird abgeglichen …');
  location.hash = '#/ordner/'; neuLaden();
  indexLief = true; statusSpaeter(800);   // Fortschritt zeigen und nach dem Abgleich die Ansicht neu laden
}

// Album neu einlesen, z. B. nachdem im Explorer Dateien hineinkopiert wurden. Ergebnis kommt als Meldung, sobald der Index fertig ist.
let einlesenMelden = false;
async function neuEinlesen() {
  let r;
  try { r = await postJson('/api/index/neu', {}); }
  catch (e) { alert(e.message); return; }
  einlesenMelden = true;
  if (r.spaeter) { meldung('Bildband berechnet gerade noch Fingerabdrücke. Danach liest es das Album automatisch neu ein.'); statusSpaeter(2000); return; }
  meldung('Album wird neu eingelesen …');
  indexLief = true; statusSpaeter(500);
}

function ordnerMenue(pfad, anzahl, dateien = []) {
  const albumWechsel = !pfad && zustand.lokal;
  const knopf = (text, aktion, gefahr) => el('button', { type: 'button', class: 'menue-eintrag' + (gefahr ? ' gefahr' : ''), text,
    onclick: (e) => { e.target.closest('details').open = false; aktion(); } });
  const darf = zustand.loeschenErlaubt;
  const bilder = dateien.filter((d) => d.t === 'bild').length;
  return el('details', { class: 'menue' }, el('summary', { class: 'knopf klein', text: 'Ordner …' }),
    el('div', { class: 'menue-liste' },
      bilder > 1 ? knopf('🔁 Ähnliche Bilder finden', () => serienSuchen(pfad)) : null,
      knopf('⟳ Neu einlesen', neuEinlesen),
      darf ? knopf('＋ Neuer Unterordner', () => neuerOrdner(pfad)) : null,
      darf && pfad ? knopf('Umbenennen', () => ordnerUmbenennen(pfad)) : null,
      darf && pfad ? knopf('Verschieben nach …', () => ordnerVerschieben(pfad)) : null,
      darf && pfad ? knopf('Ordner löschen', () => ordnerLoeschen(pfad, anzahl), true) : null,
      albumWechsel ? knopf('Album-Ordner ändern …', albumOrdnerAendern) : null));
}

// ---------- Ähnliche Serien in einem Album-Ordner (Vorschlag; läuft im Hintergrund) ----------
async function serienSuchen(pfad) {
  let z;
  try { z = await holeJson(`/api/ordner/serien?start=1&pfad=${encodeURIComponent(pfad)}`); }
  catch (e) { alert(e.message); return; }
  const warten = async () => {
    try { z = await holeJson(`/api/ordner/serien?pfad=${encodeURIComponent(pfad)}`); } catch { return; }
    if (z.laeuft) { meldung(`Ähnliche Bilder werden gesucht … ${z.gesamt ? Math.floor(z.fertig * 100 / z.gesamt) + ' %' : ''}`); setTimeout(warten, 1200); return; }
    if (z.fehler) { alert(z.fehler); return; }
    serienSetzen(pfad, z.ergebnis || []);
    const n = (z.ergebnis || []).length;
    meldung(n ? `${n} ${n === 1 ? 'Serie' : 'Serien'} ähnlicher Bilder gefunden.` : 'Keine Serien ähnlicher Bilder gefunden.');
    neuLaden();
  };
  meldung('Ähnliche Bilder werden gesucht …');
  setTimeout(warten, 600);
}
function serienSetzen(pfad, serien) {
  serienMarken.clear();
  ordnerSerien = serien.length ? { pfad, serien } : null;
  serien.forEach((s, i) => s.ids.forEach((id, j) => serienMarken.set(id, { nr: i + 1, pos: j + 1, n: s.ids.length, beste: id === s.beste, farbe: i % 2 ? 'serie-b' : 'serie-a' })));
}
function serienKasten(pfad) {
  const s = ordnerSerien.serien;
  const doppler = s.flatMap((x) => x.ids.filter((id) => id !== x.beste));
  const archiv = el('button', { class: 'knopf klein', type: 'button', text: '🗄 Ins Archiv …', hidden: !zustand.loeschenErlaubt,
    title: 'Ausgewählte Bilder nach _Archiv\\Duplikate\\Serien verschieben (nicht gelöscht, aber nicht mehr im Album)', onclick: async () => {
      const ids = [...auswahl.ids];
      if (!ids.length) { alert('Erst Bilder auswählen, z. B. mit „Doppler auswählen“.'); return; }
      if (!confirm(`${anzahlText(ids.length)} ins Archiv legen?\n\nSie kommen nach „_Archiv\\Duplikate\\Serien\\Jahr\\Jahr-Monat“ im Album-Ordner. ` +
        'Gelöscht wird nichts, aber sie erscheinen nicht mehr im Album und kommen nicht in die Sicherung.')) return;
      let ok = 0; const fehler = [];
      for (let i = 0; i < ids.length; i += 50) {
        meldung(`Ins Archiv … ${Math.floor(i * 100 / ids.length)} %`);
        try { const e = await postJson('/api/dateien/archivieren', { ids: ids.slice(i, i + 50) }); ok += e.ok; fehler.push(...e.fehler); }
        catch (e) { fehler.push(e.message); break; }
      }
      if (fehler.length) alert(`${fehler.length} Datei(en) konnten nicht ins Archiv gelegt werden:\n\n` + fehler.slice(0, 10).join('\n'));
      meldung(`${anzahlText(ok)} ins Archiv gelegt (_Archiv\\Duplikate\\Serien).`);
      serienSetzen(pfad, s.map((x) => ({ ...x, ids: x.ids.filter((id) => !ids.includes(id)) })).filter((x) => x.ids.length > 1));
      auswahlBeenden(); neuLaden();
    } });
  return el('div', { class: 'serien-kasten' },
    el('p', { text: `${s.length} ${s.length === 1 ? 'Serie' : 'Serien'} mit ${zahl(s.reduce((n, x) => n + x.ids.length, 0))} ähnlichen Bildern. ` +
      'Je Serie ist das schärfste mit ★ markiert. „Doppler auswählen“ wählt die übrigen aus. Tippe an, was du doch behalten willst. ' +
      'Dann unten „In den Papierkorb“ oder hier „Ins Archiv“.' }),
    el('div', { class: 'titel-knoepfe links' },
      el('button', { class: 'knopf klein', type: 'button', text: `Doppler auswählen (${zahl(doppler.length)})`, onclick: () => {
        if (!auswahl.aktiv) auswahlStarten(zustand.loeschenErlaubt ? loeschAktion : null, { mitTags: true });
        for (const id of doppler) auswahl.ids.add(id);
        for (const k of sichtbareKacheln()) { const an = auswahl.ids.has(+k.dataset.id); k.classList.toggle('gewaehlt', an); k.setAttribute('aria-pressed', an); }
        auswahlZaehlen();
        document.querySelector('.kachel.in-serie')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } }),
      archiv,
      el('button', { class: 'knopf klein', type: 'button', text: 'Serien ausblenden', onclick: () => { serienSetzen(pfad, []); neuLaden(); } })));
}

// ---------- Sortierhilfe für den Import-Ordner: Aufnahmen nach Ausflügen/Tagen, mit Ordner-Vorschlägen ----------
const WOCHENTAG = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
let sortierOffen = false;
function tagText(d) {
  const t = new Date(d.slice(0, 10) + 'T12:00:00');
  return `${WOCHENTAG[t.getDay()]}, ${+d.slice(8, 10)}. ${MONATE[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
}
function sortierhilfe(pfad) {
  const inhaltBox = el('div', { class: 'sortier-liste' });
  const box = el('details', { class: 'sortierhilfe', open: sortierOffen || undefined },
    el('summary', { class: 'knopf klein', text: '🧭 Sortierhilfe: nach Tagen und Ausflügen einsortieren' }), inhaltBox);
  const verschieben = async (g, ziel) => {
    try {
      const e = await postJson('/api/dateien/verschieben', { ids: g.dateien.map((d) => d.id), ziel });
      meldung(`${anzahlText(e.ok)} verschoben nach „${ziel || 'Album'}“.`);
      if (e.fehler.length) alert(`${e.fehler.length} Datei(en) konnten nicht verschoben werden:\n\n` + e.fehler.slice(0, 10).join('\n'));
    } catch (e) { alert(e.message); }
    neuLaden();
  };
  const laden = async () => {
    inhaltBox.replaceChildren(el('p', { class: 'hinweis klein', text: 'Wird gruppiert …' }));
    const gruppen = await holeJson('/api/sortierhilfe?pfad=' + encodeURIComponent(pfad));
    let pos = 0;
    const mehr = el('button', { class: 'knopf klein', type: 'button', onclick: () => anhaengen() });
    const anhaengen = () => {
      for (const ende = Math.min(gruppen.length, pos + 20); pos < ende; pos++) {
        const g = gruppen[pos];
        const zeit = g.von ? `${tagText(g.von)}${g.bis.slice(0, 10) !== g.von.slice(0, 10) ? ' – ' + tagText(g.bis) : ''}, ${g.von.slice(11, 16)}–${g.bis.slice(11, 16)} Uhr` : 'ohne Datum';
        const zielKnoepfe = g.vorschlaege.map((v) => el('button', { class: 'knopf klein vorschlag-knopf', type: 'button',
          title: `${anzahlText(v.anzahl)} vom selben Tag liegen schon dort`, text: `→ ${v.ordner}`,
          onclick: () => { if (confirm(`${anzahlText(g.dateien.length)} nach „${v.ordner}“ verschieben?`)) verschieben(g, v.ordner); } }));
        mehr.before(el('section', { class: 'sortier-gruppe' },
          el('div', { class: 'sortier-kopf' }, el('strong', { text: zeit }), el('span', { class: 'zahl', text: anzahlText(g.dateien.length) })),
          el('div', { class: 'sortier-bilder' }, ...g.dateien.slice(0, 8).map((_, i) => kachel(g.dateien, i))),
          el('div', { class: 'titel-knoepfe links' },
            el('button', { class: 'knopf klein', type: 'button', text: '↦ Verschieben nach …', onclick: async () => {
              const ziel = await ordnerWaehlen(`${anzahlText(g.dateien.length)} verschieben nach …`, () => true);
              if (ziel != null) verschieben(g, ziel);
            } }),
            el('button', { class: 'knopf klein', type: 'button', text: 'Auswählen', title: 'Diese Gruppe auswählen, z. B. um Tags zu vergeben oder zu löschen', onclick: () => {
              if (!auswahl.aktiv) auswahlStarten(zustand.loeschenErlaubt ? loeschAktion : null, { mitTags: true });
              for (const d of g.dateien) auswahl.ids.add(d.id);
              for (const k of sichtbareKacheln()) { const an = auswahl.ids.has(+k.dataset.id); k.classList.toggle('gewaehlt', an); }
              auswahlZaehlen();
            } }),
            ...zielKnoepfe)));
      }
      mehr.textContent = `Weitere Gruppen (${zahl(gruppen.length - pos)})`; mehr.hidden = pos >= gruppen.length;
    };
    inhaltBox.replaceChildren(el('p', { class: 'hinweis klein', text: `${zahl(gruppen.length)} Gruppen. Eine neue Gruppe beginnt, wenn zwischen zwei Aufnahmen mehr als 4 Stunden liegen. ` +
      'Die Knöpfe „→ Ordner“ schlagen Ordner vor, in denen schon Bilder von denselben Tagen liegen.' }), mehr);
    anhaengen();
  };
  box.addEventListener('toggle', () => { sortierOffen = box.open; if (box.open && !inhaltBox.childElementCount) laden().catch((e) => inhaltBox.replaceChildren(el('p', { class: 'hinweis', text: e.message }))); });
  if (sortierOffen) setTimeout(() => { if (!inhaltBox.childElementCount) laden(); });
  return box;
}

// ---------- „An diesem Tag“: Aufnahmen vom heutigen Kalendertag aus früheren Jahren ----------
async function anDiesemTagStreifen() {
  // Je früherem Jahr ein Bild (vom heutigen Tag oder dem nächstgelegenen), von „vor 1 Jahr“ bis zur ältesten Aufnahme
  let auswahl, liste;
  try { [auswahl, liste] = await Promise.all([holeJson('/api/rueckblick'), holeJson('/api/andiesemtag')]); } catch { return null; }
  if (!auswahl.length) return null;
  const heute = new Date();
  const jahre = (d) => heute.getFullYear() - +d.d.slice(0, 4);
  const genau = (d) => +d.d.slice(5, 7) === heute.getMonth() + 1 && +d.d.slice(8, 10) === heute.getDate();
  return el('section', { class: 'heute' },
    el('div', { class: 'heute-kopf' }, el('h2', { class: 'abschnitt', text: `📅 An diesem Tag · ${heute.getDate()}. ${MONATE[heute.getMonth()]}` }),
      liste.length ? el('a', { class: 'heute-alle', href: '#/andiesemtag', title: 'Alle Aufnahmen genau von diesem Kalendertag', text: `Alle ${zahl(liste.length)} →` }) : null),
    el('div', { class: 'heute-reihe' }, ...auswahl.map((d, i) => {
      const k = kachel(auswahl, i);
      const text = (jahre(d) === 1 ? 'vor 1 Jahr' : `vor ${jahre(d)} Jahren`) + (genau(d) ? '' : ` · ${+d.d.slice(8, 10)}.${+d.d.slice(5, 7)}.`);
      k.append(el('span', { class: 'heute-jahr', text }));
      return k;
    })));
}
async function zeigeAnDiesemTag() {
  setzeReiter('ordner');
  const heute = new Date();
  setzePfad([{ name: 'Album', href: '#/ordner/' }, { name: 'An diesem Tag' }]);
  const liste = await holeJson('/api/andiesemtag');
  inhalt.replaceChildren(titel(`An diesem Tag · ${heute.getDate()}. ${MONATE[heute.getMonth()]}`, liste.length, liste.length ? groessenSchalter(liste) : null,
    liste.length ? auswaehlenKnopf() : null),
    liste.length ? raster(liste, { monatsKoepfe: true }) : el('p', { class: 'hinweis', text: 'Von diesem Kalendertag gibt es aus früheren Jahren keine Aufnahmen.' }));
}

// ---------- Freie Suche über Ordner, Dateinamen, Tags, Jahr und Monat ----------
async function zeigeSuche(start) {
  setzeReiter('suche'); setzePfad([{ name: 'Suche' }]);
  const feld = el('input', { type: 'search', class: 'suche-feld', placeholder: 'z. B. Bremen 2019, Weihnachten, Urlaub Mai', 'aria-label': 'Suchen', enterkeyhint: 'search', value: start });
  const ergebnis = el('div', { class: 'suche-ergebnis' });
  let stand = 0, uhr = null;
  const suchen = async () => {
    const q = feld.value.trim(); const meins = ++stand;
    history.replaceState(null, '', q ? '#/suche/' + encodeURIComponent(q) : '#/suche');
    if (!q) { ergebnis.replaceChildren(el('p', { class: 'hinweis klein', text: 'Gesucht wird in Ordnernamen, Dateinamen und Tags. Jahreszahlen (2019) und Monatsnamen (Mai) grenzen nach Datum ein. Mehrere Wörter: alle müssen passen.' })); return; }
    ergebnis.replaceChildren(el('p', { class: 'hinweis klein', text: 'Sucht …' }));
    let r;
    try { r = await holeJson('/api/suche?q=' + encodeURIComponent(q)); } catch (e) { ergebnis.replaceChildren(el('p', { class: 'hinweis', text: e.message })); return; }
    if (meins !== stand) return;
    const teile = [];
    if (r.ordner.length) teile.push(el('h2', { class: 'abschnitt', text: `Ordner (${zahl(r.ordner.length)})` }),
      el('div', { class: 'such-ordner' }, ...r.ordner.map((o) => el('a', { class: 'knopf klein', href: ordnerHref(o), text: '📁 ' + o }))));
    if (r.dateien.length) teile.push(el('div', { class: 'titelzeile' }, el('h2', { class: 'abschnitt', text: `Bilder und Videos (${zahl(r.dateien.length)}${r.mehr ? '+' : ''})` }),
      el('span', { class: 'titel-knoepfe' }, groessenSchalter(r.dateien), auswaehlenKnopf())), raster(r.dateien, { monatsKoepfe: true }));
    if (r.mehr) teile.push(el('p', { class: 'hinweis klein', text: 'Es gibt noch mehr Treffer. Ein weiteres Wort grenzt die Suche ein.' }));
    if (!teile.length) teile.push(el('p', { class: 'hinweis', text: 'Nichts gefunden.' }));
    ergebnis.replaceChildren(...teile);
  };
  feld.addEventListener('input', () => { clearTimeout(uhr); uhr = setTimeout(suchen, 350); });
  inhalt.replaceChildren(titel('Suche', null), feld, ergebnis);
  feld.focus();
  await suchen();
}

async function zeigeOrdner(pfad) {
  setzeReiter('ordner');
  const teile = pfad ? pfad.split('\\') : [];
  setzePfad([{ name: 'Album', href: '#/ordner/' }, ...teile.map((t, i) => ({ name: t, href: '#/ordner/' + kodiere(teile.slice(0, i + 1).join('\\')) }))]);
  if (ordnerSerien && ordnerSerien.pfad !== pfad) serienSetzen(pfad, []);   // Serien gelten nur für ihren Ordner
  let d;
  const heute = !pfad ? anDiesemTagStreifen() : null;
  try { d = await holeJson('/api/ordner?pfad=' + encodeURIComponent(pfad)); }
  catch (e) {   // Ordner gibt es nicht mehr (z. B. leer geworden und entfernt): zum nächsten vorhandenen übergeordneten
    if (pfad && /unbekannt/i.test(e.message)) { location.replace(ordnerHref(teile.slice(0, -1).join('\\'))); return; }
    throw e;
  }
  if (pfad && !d.import) merkeOrdner(pfad);   // wird beim Import als Zielordner vorgeschlagen (der Import-Ordner selbst hat eine eigene Option)
  const kinder = [titel(teile.at(-1) || 'Album', d.anzahl, d.dateien.length ? groessenSchalter(d.dateien) : null,
    d.dateien.length ? auswaehlenKnopf() : null,
    !pfad && zustand.lokal ? el('a', { class: 'knopf klein', href: '#/sicherung', text: '💾 Sicherung', title: 'Album auf eine andere Platte sichern oder eine Sicherung zurückspielen' }) : null,
    !pfad && zustand.loeschenErlaubt ? el('a', { class: 'knopf klein', href: '#/papierkorb', title: 'Gelöschte Bilder ansehen und wiederherstellen',
      text: zustand.papierkorb ? `🗑 Papierkorb (${zahl(zustand.papierkorb)})` : '🗑 Papierkorb' }) : null,
    ordnerMenue(pfad, d.anzahl, d.dateien))];
  if (!pfad && zustand.albumFehlt) {
    kinder.push(el('div', { class: 'sich-box warnung' },
      el('strong', { text: `Das Album wurde nicht gefunden${zustand.album ? ': ' + zustand.album : ''}.` }),
      el('p', { text: 'Ist die Platte angesteckt? Danach Bildband neu starten. Liegt das Album jetzt woanders: ' },
        el('button', { type: 'button', class: 'link-knopf', text: 'Album-Ordner ändern', onclick: albumOrdnerAendern }),
        document.createTextNode('. Ist die Platte defekt: '), el('a', { href: '#/sicherung', text: 'Sicherung zurückspielen' }))));
  }
  if (d.ordner.length) {
    kinder.push(el('div', { class: 'karten' }, ...d.ordner.map((o) =>
      karte('#/ordner/' + kodiere(o.pfad), o.name, (o.anzahl ? anzahlText(o.anzahl) : 'leer') + (o.import ? ' · Import-Ziel' : ''),
        o.titel, o.import ? '📥' : '📁'))));
  }
  const streifen = heute ? await heute : null;   // Rückblick unter den Ordnern: die Ordner sind wichtiger
  if (streifen) kinder.push(streifen);
  if (d.dateien.length) {
    if (d.ordner.length) kinder.push(el('h2', { class: 'abschnitt', text: `In diesem Ordner (${zahl(d.dateien.length)})` }));
    if (d.import && d.dateien.length > 1 && zustand.loeschenErlaubt) kinder.push(sortierhilfe(pfad));
    if (ordnerSerien?.pfad === pfad) kinder.push(serienKasten(pfad));
    kinder.push(raster(d.dateien));
  }
  if (!d.ordner.length && !d.dateien.length) kinder.push(el('p', { class: 'hinweis', text: d.import
    ? 'Noch leer. Hierher kommen neue Bilder beim Import, wenn du den Standard „In den Ordner Import“ lässt. Von hier sortierst du sie später mit „Verschieben …“ ein.'
    : 'Dieser Ordner ist leer.' }));
  inhalt.replaceChildren(...kinder);
}

// ---------- Dubletten aufräumen ----------
async function zeigeAufraeumen() {
  setzeReiter('dubletten');
  setzePfad([{ name: 'Dubletten', href: '#/dubletten' }, { name: 'Aufräumen' }]);
  const v = await holeJson('/api/dubletten/aufraeumen');
  const pfadText = (d) => (d.o ? d.o + '\\' : '') + d.n;
  if (!v.dateien) { inhalt.replaceChildren(titel('Aufräumen'), el('p', { class: 'hinweis', text: 'Im Album gibt es keine doppelten Kopien mehr.' })); return; }
  const kopien = (n) => `${zahl(n)} ${n === 1 ? 'Kopie' : 'Kopien'}`;
  const los = el('button', { class: 'knopf gefahr', type: 'button', text: `${kopien(v.dateien)} in den Papierkorb`, onclick: async () => {
    if (!confirm(`${kopien(v.dateien)} (${mb(v.bytes)}) in den Papierkorb verschieben?\n\nSie lassen sich unter „Papierkorb“ wiederherstellen.`)) return;
    los.disabled = true; let ok = 0; const fehler = [];
    for (let i = 0; i < v.ids.length; i += 200) {
      los.textContent = `Wird aufgeräumt … ${zahl(i)} / ${zahl(v.ids.length)}`;
      try { const e = await postJson('/api/loeschen', { ids: v.ids.slice(i, i + 200) }); ok += e.ok; fehler.push(...e.fehler); }
      catch (e) { fehler.push(e.message); break; }
    }
    meldung(`${kopien(ok)} in den Papierkorb verschoben.`);
    if (fehler.length) alert(`${fehler.length} Kopien konnten nicht verschoben werden:\n\n` + fehler.slice(0, 10).join('\n'));
    location.hash = '#/dubletten';
  } });
  inhalt.replaceChildren(titel('Dubletten aufräumen'),
    el('p', { text: `In ${zahl(v.gruppen)} ${v.gruppen === 1 ? 'Gruppe' : 'Gruppen'} liegen mehrere gleiche Dateien im Album. Je Gruppe bleibt eine Datei, ` +
      `${v.dateien === 1 ? 'die andere Kopie' : `die übrigen ${kopien(v.dateien)}`} (${mb(v.bytes)}) ${v.dateien === 1 ? 'kommt' : 'kommen'} in den Papierkorb.` }),
    el('p', { class: 'hinweis klein', text: 'Behalten wird die Datei im passendsten Ordner: nicht in Ordnern wie „Sonstiges“, „unsicher“, „ohne Datum“ oder „Import“, ' +
      'ohne Kopie-Endung wie „_01“ oder „(2)“, mit Datum, möglichst tief einsortiert. Einzelne Gruppen kannst du stattdessen in der Dubletten-Liste mit dem Häkchen „behalten“ selbst entscheiden.' }),
    el('div', { class: 'titel-knoepfe' }, los, el('a', { class: 'knopf', href: '#/dubletten', text: 'Abbrechen' })),
    el('h2', { class: 'abschnitt', text: 'Vorschau: die größten Gruppen' }),
    el('ul', { class: 'vorschlag' }, ...v.beispiele.map((b) => el('li', {},
      el('div', { class: 'behalten', text: '✓ bleibt: ' + pfadText(b.behalten) }),
      ...b.weg.map((w) => el('div', { class: 'weg', text: '→ Papierkorb: ' + pfadText(w) }))))));
}

// ---------- Archiv-Kopien aufräumen ----------
// Kopien in _Archiv\Duplikate, deren Inhalt auch im Album liegt, in den Papierkorb. Die Datei im Album bleibt immer.
async function zeigeArchivAufraeumen() {
  setzeReiter('dubletten');
  setzePfad([{ name: 'Dubletten', href: '#/dubletten' }, { name: 'Archiv-Kopien aufräumen' }]);
  const v = await holeJson('/api/dubletten/archiv');
  const pfadText = (d) => (d.o ? d.o + '\\' : '') + d.n;
  const kopien = (n) => `${zahl(n)} ${n === 1 ? 'Archiv-Kopie' : 'Archiv-Kopien'}`;
  if (!v.dateien) { inhalt.replaceChildren(titel('Archiv-Kopien aufräumen'), el('p', { class: 'hinweis', text: 'Im Archiv liegen keine Kopien von Dateien aus dem Album.' })); return; }
  const los = el('button', { class: 'knopf gefahr', type: 'button', text: `${kopien(v.dateien)} in den Papierkorb`, onclick: async () => {
    if (!await jaNein('Archiv-Kopien aufräumen?',
      `${kopien(v.dateien)} (${mb(v.bytes)}) kommen in den Papierkorb. Von jeder Datei bleibt die Kopie im Album erhalten. ` +
      'Bildband prüft das vor jeder Datei noch einmal. Platz wird erst frei, wenn du danach den Papierkorb leerst.', 'Ja, aufräumen')) return;
    los.disabled = true; let ok = 0; const fehler = [];
    for (let i = 0; i < v.wids.length; i += 200) {
      los.textContent = `Wird aufgeräumt … ${zahl(i)} / ${zahl(v.wids.length)}`;
      try { const e = await postJson('/api/loeschen', { ids: [], archiv: v.wids.slice(i, i + 200), nur_mit_album: true }); ok += e.ok; fehler.push(...e.fehler); }
      catch (e) { fehler.push(e.message); break; }
    }
    meldung(`${kopien(ok)} in den Papierkorb verschoben.`);
    if (fehler.length) alert(`${zahl(fehler.length)} Archiv-Kopien wurden nicht verschoben:\n\n` + fehler.slice(0, 10).join('\n'));
    location.hash = '#/dubletten';
  } });
  inhalt.replaceChildren(titel('Archiv-Kopien aufräumen'),
    el('p', { text: `Im Archiv (_Archiv\\Duplikate) liegen ${kopien(v.dateien)} (${mb(v.bytes)}) von Dateien, die auch im Album liegen. ` +
      'Sie kommen in den Papierkorb. Die Datei im Album bleibt jeweils erhalten.' }),
    el('p', { class: 'hinweis klein', text: 'Archiv-Kopien, zu denen es im Album keine Datei gibt, bleiben unberührt. ' +
      'Aus dem Papierkorb lässt sich alles wiederherstellen. Den Platz auf der Platte gibt erst „Papierkorb leeren“ frei.' }),
    el('div', { class: 'titel-knoepfe' }, los, el('a', { class: 'knopf', href: '#/dubletten', text: 'Abbrechen' })),
    el('h2', { class: 'abschnitt', text: 'Vorschau: die größten Kopien' }),
    el('ul', { class: 'vorschlag' }, ...v.beispiele.map((b) => el('li', {},
      el('div', { class: 'behalten', text: '✓ bleibt im Album: ' + pfadText(b.behalten) }),
      el('div', { class: 'weg', text: `→ Papierkorb: ${b.weg} (${mb(b.g || 0)})` })))));
}

// ---------- Papierkorb ----------
// Sicherheitsabfrage mit großen Knöpfen JA / NEIN; „Nein“ ist vorausgewählt, Esc oder Tippen daneben heißt Nein
function jaNein(ueberschrift, text, jaText = 'Ja') {
  return new Promise((fertig) => {
    let ja = false;
    const nein = el('button', { class: 'knopf', type: 'button', text: 'Nein', onclick: () => dlg.close() });
    const dlg = el('dialog', { class: 'dialog ja-nein', onclick: (e) => { if (e.target === dlg) dlg.close(); } },
      el('h2', { text: ueberschrift }),
      el('p', { text }),
      el('div', { class: 'dialog-knoepfe' }, nein,
        el('button', { class: 'knopf gefahr', type: 'button', text: jaText, onclick: () => { ja = true; dlg.close(); } })));
    dlg.addEventListener('close', () => { dlg.remove(); fertig(ja); });
    document.body.append(dlg); dlg.showModal(); nein.focus();
  });
}

async function zeigePapierkorb() {
  setzeReiter('');
  setzePfad([{ name: 'Papierkorb' }]);
  const liste = await holeJson('/api/papierkorb');
  zustand.papierkorb = liste.length;
  const summe = liste.reduce((s, p) => s + (p.g || 0), 0);
  const kinder = [titel('Papierkorb', null,
    liste.length && zustand.loeschenErlaubt ? el('button', { class: 'knopf klein', type: 'button', text: 'Alle wiederherstellen', onclick: async () => {
      if (!confirm(`Alle ${zahl(liste.length)} Einträge an ihren alten Ort zurückholen?`)) return;
      if (await wiederherstellen(liste.map((p) => p.id))) neuLaden();
    } }) : null,
    // Endgültig leeren: zwei Rückfragen; gelöscht werden genau die hier angezeigten Einträge
    liste.length && zustand.loeschenErlaubt ? el('button', { class: 'knopf klein gefahr', type: 'button', text: '🗑 Papierkorb leeren …', onclick: async () => {
      const was = `${zahl(liste.length)} ${liste.length === 1 ? 'Eintrag' : 'Einträge'} (${mb(summe)})`;
      if (!await jaNein('Papierkorb leeren?',
        `${was} werden ENDGÜLTIG gelöscht – auch von der Festplatte. Das lässt sich nicht rückgängig machen.`, 'Ja, endgültig löschen')) return;
      try {
        const e = await postJson('/api/papierkorb/leeren', { ids: liste.map((p) => p.id), bestaetigt: true });
        meldung(`Papierkorb geleert: ${zahl(e.ok)} ${e.ok === 1 ? 'Eintrag' : 'Einträge'} endgültig gelöscht (${mb(e.bytes)} frei).`);
        if (e.fehler.length) alert(`${e.fehler.length} Einträge konnten nicht gelöscht werden:\n\n` + e.fehler.slice(0, 10).join('\n'));
      } catch (e) { alert(e.message); }
      neuLaden();
    } }) : null,
    liste.length ? groessenSchalter() : null),
    el('p', { class: 'hinweis klein', text: (liste.length ? `${zahl(liste.length)} ${liste.length === 1 ? 'Eintrag' : 'Einträge'} · ${mb(summe)}. ` : '') +
      'Gelöschtes liegt im Album-Ordner unter „_Archiv\\Papierkorb“. Antippen wählt aus, dann „Wiederherstellen“. ' +
      '„Papierkorb leeren“ löscht alles darin endgültig.' })];
  if (!liste.length) { kinder.push(el('p', { class: 'hinweis', text: 'Der Papierkorb ist leer.' })); inhalt.replaceChildren(...kinder); return; }
  const aktion = { text: 'Wiederherstellen', ausfuehren: async (ids) => (await wiederherstellen(ids)) > 0 };
  kinder.push(el('div', { class: 'raster' }, ...liste.map((p) => {
    const k = el('button', { class: 'kachel', type: 'button', 'data-id': p.id, title: `${p.n}\nvorher in: ${p.o || 'Album'}\ngelöscht am ${p.am}`,
      onclick: () => { if (!auswahl.aktiv) auswahlStarten(aktion); auswahlUmschalten(k, p.id); } },
      p.t === 'ordner' ? el('span', { class: 'pk-ordner', text: '📁' }) : vorschauBildUrl(`/papierkorb/vorschau/${p.id}`, p.n),
      el('span', { class: 'pk-ort', text: p.t === 'ordner' ? `${p.n} (${anzahlText(p.anzahl || 0)})` : (p.o || 'Album') }),
      el('span', { class: 'haken', 'aria-hidden': 'true', text: '✓' }));
    return k;
  })));
  inhalt.replaceChildren(...kinder);
}

// ---------- Tags: Übersicht und Filter (kombinierbar, über alle Ordner hinweg) ----------
// Adresse: #/tags = Übersicht, #/tags/3+7 = Dateien mit Tag 3 UND 7, „fav“ steht für Favoriten
const tagHref = (sel) => '#/tags' + (sel.length ? '/' + sel.join('+') : '');
let tagSuchtext = '';   // Suchtext der Tag-Wolke bleibt beim Antippen eines Tags erhalten
// Reiter „Tags“ oben angetippt: Suche leeren, damit wieder alle Tags zu sehen sind
document.querySelector('.reiter a[data-reiter="tags"]')?.addEventListener('click', () => { tagSuchtext = ''; });

async function tagAktion(was, daten) {
  try { return await postJson('/api/tags/' + was, daten); }
  catch (e) { alert(e.message); return null; }
}

function farbeWaehlen(t) {
  const f = el('input', { type: 'color', value: t.farbe || '#a8b4c4', class: 'unsichtbar' });
  f.addEventListener('change', async () => { f.remove(); if (await tagAktion('aendern', { id: t.id, farbe: f.value })) neuLaden(); });
  document.body.append(f); f.click();
}

async function zeigeTags(auswahlText) {
  // Auswahl in der Adresse: Tag-IDs, „fav“ und Ordner-Tags als „o:<Name>“ (URL-kodiert, damit „+“ und „/“ im Namen gehen)
  const sel = (auswahlText || '').split('+').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return ''; } })
    .filter((s) => s === 'fav' || /^\d+$/.test(s) || (s.startsWith('o:') && s.length > 2));
  setzeReiter(sel.length === 1 && sel[0] === 'fav' ? 'favoriten' : 'tags');   // nur Favoriten: eigener Reiter oben
  const nurFav = sel.includes('fav');
  const tagIds = sel.filter((s) => /^\d+$/.test(s)).map(Number);
  const ordnerNamen = sel.filter((s) => s.startsWith('o:')).map((s) => s.slice(2));
  const tags = await alleTags();   // enthält auch die Ordnernamen (vom Server automatisch als Tags vergeben)
  const umschalten = (s) => tagHref((sel.includes(s) ? sel.filter((x) => x !== s) : [...sel, s]).map(encodeURIComponent));
  const neuerTag = el('button', { class: 'knopf klein', type: 'button', text: '＋ Neuer Tag', onclick: async () => {
    const name = prompt('Name des neuen Tags (z. B. „Auto“):');
    if (name == null || !name.trim()) return;
    const e = await tagAktion('anlegen', { name });
    if (e) { meldung(`Tag „${name.trim()}“ angelegt. Vergeben: Bilder auswählen und „Tags …“ antippen.`); neuLaden(); }
  } });

  // Tag-Wolke: alle Tags alphabetisch, häufige größer; gewählte hervorgehoben. Darüber eine Suche, die die Wolke filtert.
  const max = Math.max(1, ...tags.map((t) => t.anzahl || 0));
  const chips = tags.slice().sort((a, b) => a.name.localeCompare(b.name, 'de')).map((t) => {
    const c = tagChip(t, { href: umschalten(String(t.id)), anzahl: t.anzahl });
    c.style.setProperty('--wolke', (0.85 + 0.75 * Math.log1p(t.anzahl || 0) / Math.log1p(max)).toFixed(2) + 'rem');
    c.dataset.name = t.name.toLowerCase();
    if (tagIds.includes(t.id)) { c.classList.add('gewaehlt'); c.setAttribute('aria-pressed', 'true'); }
    return c;
  });
  // Ältere Adressen mit Ordner-Filter („o:Name“): als gewählter Chip zeigen, damit man ihn wieder abwählen kann
  const ordnerChips = ordnerNamen.map((n) => {
    const c = tagChip({ name: '📁 ' + n, farbe: '#8fa3b8' }, { href: umschalten('o:' + n) });
    c.classList.add('ordner-tag', 'gewaehlt'); c.setAttribute('aria-pressed', 'true'); c.dataset.name = n.toLowerCase();
    return c;
  });
  const alleChips = [...chips, ...ordnerChips];
  const keinTreffer = el('p', { class: 'hinweis klein', hidden: true, text: 'Kein Tag passt zur Suche.' });
  const suche = el('input', { type: 'search', class: 'tag-suche', placeholder: 'Tag suchen …', 'aria-label': 'Tag suchen', enterkeyhint: 'go', value: tagSuchtext });
  const filtern = () => {
    tagSuchtext = suche.value;
    const s = suche.value.trim().toLowerCase();
    for (const c of alleChips) {
      const gewaehlt = c.classList.contains('gewaehlt');   // gewählte bleiben immer sichtbar
      c.hidden = !gewaehlt && !!s && !c.dataset.name.includes(s);
    }
    keinTreffer.hidden = !s || alleChips.some((c) => !c.hidden && !c.classList.contains('gewaehlt'));
  };
  suche.addEventListener('input', filtern);
  suche.addEventListener('keydown', (e) => {   // Enter: ersten passenden (noch nicht gewählten) Tag öffnen
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const erster = alleChips.find((c) => !c.hidden && !c.classList.contains('gewaehlt'));
    if (erster) { tagSuchtext = ''; location.hash = erster.getAttribute('href'); }
  });
  const leiste = el('div', { class: 'tag-bereich' },
    suche,
    el('div', { class: 'tag-filter tag-wolke', role: 'group', 'aria-label': 'Nach Tags filtern' },
      el('a', { class: 'tag-chip fav' + (nurFav ? ' gewaehlt' : ''), href: umschalten('fav'), 'aria-pressed': nurFav }, '♥ Favoriten'),
      ...chips, ...ordnerChips),
    keinTreffer);
  filtern();
  if (tagSuchtext) setTimeout(() => { suche.focus(); suche.setSelectionRange(suche.value.length, suche.value.length); });

  if (!sel.length) {
    setzePfad([{ name: 'Tags' }]);
    inhalt.replaceChildren(titel('Tags', null, neuerTag),
      el('p', { class: 'hinweis klein', text: tags.length
        ? 'Tippe auf einen Tag, um alle Bilder damit zu sehen – egal in welchem Ordner. Weitere Tags antippen grenzt ein (Bilder, die alle gewählten Tags haben). Ordnernamen sind automatisch Tags: Jedes Bild trägt die Namen seiner Ordner (ohne Jahres- und Datumsordner) – „Autos“ zeigt also alles aus Ordnern namens Autos samt Unterordnern. Zum Löschen einen oder mehrere Tags antippen, dann „🗑 Tags löschen“.'
        : 'Noch keine Tags. Lege einen an, oder öffne ein Bild und tippe auf 🏷. In Ordnern und der Zeitleiste kannst du mit „Auswählen“ in der unteren Leiste viele Bilder auf einmal taggen.' }),
      leiste);
    return;
  }
  const namen = sel.map((s) => s === 'fav' ? '♥ Favoriten' : s.startsWith('o:') ? '📁 ' + s.slice(2) : (tags.find((t) => t.id === +s) || { name: '?' }).name);
  setzePfad([{ name: 'Tags', href: '#/tags' }, { name: namen.join(' + ') }]);
  const dateien = await holeJson(`/api/tag?ids=${tagIds.join(',')}&fav=${nurFav ? 1 : 0}&ordner=${encodeURIComponent(ordnerNamen.join('|'))}`);

  // Alle gewählten Tags löschen (ein oder mehrere; Favoriten und alte Ordner-Filter zählen nicht dazu)
  const gewaehlte = tagIds.map((id) => tags.find((x) => x.id === id)).filter(Boolean);
  const tagsLoeschen = async () => {
    const liste = gewaehlte.map((t) => `• ${t.name} (${anzahlText(t.anzahl)})`).join('\n');
    const einer = gewaehlte.length === 1;
    if (!confirm(`${einer ? 'Diesen Tag' : `Diese ${gewaehlte.length} Tags`} löschen?\n\n${liste}\n\n`
      + `${einer ? 'Der Tag wird' : 'Die Tags werden'} bei allen Bildern entfernt. Die Bilder selbst bleiben unverändert.`
      + (gewaehlte.some((t) => t.ordner) ? `\n\nTags von Ordnernamen werden danach nicht mehr automatisch vergeben. (Wer einen später wieder will, legt ihn über „Neuer Tag“ neu an.)` : ''))) return;
    let ok = 0;
    for (const t of gewaehlte) if (await tagAktion('loeschen', { id: t.id })) ok++;
    meldung(ok === 1 && einer ? `Tag „${gewaehlte[0].name}“ gelöscht.` : ok === gewaehlte.length ? `${ok} Tags gelöscht.` : `${ok} von ${gewaehlte.length} Tags gelöscht.`);
    tagSuchtext = '';
    if (location.hash === '#/tags') neuLaden(); else location.hash = '#/tags';
  };
  const loeschKnopf = gewaehlte.length ? el('button', { type: 'button', class: 'knopf klein gefahr',
    text: gewaehlte.length === 1 ? '🗑 Tag löschen' : `🗑 ${gewaehlte.length} Tags löschen`,
    title: 'Alle oben gewählten Tags löschen – weitere Tags antippen, um mehrere auf einmal zu löschen', onclick: tagsLoeschen }) : null;

  // Genau ein Tag gewählt: verwalten (umbenennen, Farbe, löschen)
  let verwalten = loeschKnopf;
  if (tagIds.length === 1 && !nurFav && !ordnerNamen.length) {
    const t = gewaehlte[0];
    if (t) {
      const knopf = (text, aktion, gefahr) => el('button', { type: 'button', class: 'menue-eintrag' + (gefahr ? ' gefahr' : ''), text,
        onclick: (e) => { e.target.closest('details').open = false; aktion(); } });
      const umbenennen = async () => {
        const eingabe = prompt(`Neuer Name für den Tag „${t.name}“:`, t.name);
        const name = (eingabe || '').trim().replace(/\s+/g, ' ');
        if (!name || name === t.name) return;
        const vorhanden = tags.find((x) => x.id !== t.id && x.name.toLowerCase() === name.toLowerCase());
        if (vorhanden) {
          if (!confirm(`Einen Tag „${vorhanden.name}“ gibt es schon (${anzahlText(vorhanden.anzahl)}).\n\n`
            + `Beide zusammenführen? Alle Bilder mit „${t.name}“ bekommen dann „${vorhanden.name}“, und „${t.name}“ verschwindet.`)) return;
          const e = await tagAktion('aendern', { id: t.id, name, zusammenfuehren: true });
          if (e) { meldung(`„${t.name}“ mit „${vorhanden.name}“ zusammengeführt.`); location.hash = tagHref([String(e.id)]); }
          return;
        }
        if (await tagAktion('aendern', { id: t.id, name })) {
          meldung(`Tag umbenannt in „${name}“.` + (t.ordner ? ' Die Bilder behalten ihn; der Ordnername wird nicht mehr automatisch als Tag vergeben.' : ''));
          neuLaden();
        }
      };
      verwalten = el('span', { class: 'titel-knoepfe' },
        el('button', { type: 'button', class: 'knopf klein', text: '✎ Umbenennen', title: 'Tag umbenennen (vorhandener Name: zusammenführen)', onclick: umbenennen }),
        loeschKnopf, el('details', { class: 'menue' }, el('summary', { class: 'knopf klein', text: 'Tag …' }),
        el('div', { class: 'menue-liste' },
          knopf('Umbenennen', umbenennen),
          knopf('Farbe ändern …', () => farbeWaehlen(t)),
          knopf('Tag löschen', tagsLoeschen, true))));
    }
  }
  inhalt.replaceChildren(titel(namen.join(' + '), dateien.length, dateien.length ? groessenSchalter(dateien) : null,
    dateien.length ? auswaehlenKnopf() : null, verwalten),
    leiste,
    dateien.length ? raster(dateien) : el('p', { class: 'hinweis', text: sel.length > 1 ? 'Kein Bild hat alle gewählten Tags.' : 'Noch keine Bilder mit diesem Tag.' }));
}

async function zeigeZeit(jahr, monat) {
  setzeReiter('zeit');
  const jahre = await holeJson('/api/zeitleiste');
  if (jahr == null) {
    setzePfad([{ name: 'Zeitleiste' }]);
    inhalt.replaceChildren(titel('Zeitleiste', jahre.reduce((s, j) => s + j.anzahl, 0)),
      el('div', { class: 'karten' }, ...jahre.map((j) =>
        karte(`#/zeit/${j.jahr ?? 'ohne'}`, j.jahr ? String(j.jahr) : 'ohne Datum', anzahlText(j.anzahl), j.titel, '🗓'))));
    return;
  }
  const j = jahre.find((x) => String(x.jahr ?? 'ohne') === jahr);
  const jahrName = jahr === 'ohne' ? 'ohne Datum' : jahr;
  if (!j) { inhalt.replaceChildren(el('p', { class: 'hinweis', text: 'Für diesen Zeitraum gibt es keine Bilder.' })); return; }
  if (monat == null && jahr !== 'ohne' && j.anzahl > 600) {
    // großes Jahr: erst die Monate zeigen
    setzePfad([{ name: 'Zeitleiste', href: '#/zeit' }, { name: jahrName }]);
    const titelIds = await Promise.all(j.monate.map((m) => m.monat
      ? holeJson(`/api/zeit?jahr=${jahr}&monat=${m.monat}`).then((l) => (l.find((x) => x.t === 'bild') || l[0] || {}).id)
      : Promise.resolve(null)));
    inhalt.replaceChildren(titel(jahrName, j.anzahl),
      el('div', { class: 'karten' }, ...j.monate.map((m, i) => karte(`#/zeit/${jahr}/${m.monat ?? ''}`,
        m.monat ? MONATE[m.monat - 1] : 'ohne Monat', anzahlText(m.anzahl), titelIds[i], '🗓'))));
    return;
  }
  const url = `/api/zeit?jahr=${jahr}` + (monat ? `&monat=${monat}` : '');
  const dateien = await holeJson(url);
  const teile = [{ name: 'Zeitleiste', href: '#/zeit' }, { name: jahrName, href: `#/zeit/${jahr}` }];
  if (monat) teile.push({ name: MONATE[monat - 1] });
  else teile[1] = { name: jahrName };
  setzePfad(teile);
  inhalt.replaceChildren(titel(monat ? `${MONATE[monat - 1]} ${jahr}` : jahrName, dateien.length, dateien.length ? groessenSchalter(dateien) : null, auswaehlenKnopf()),
    raster(dateien, { monatsKoepfe: !monat }));
}

async function route(_e, { oben = true } = {}) {
  const h = location.hash.replace(/^#\/?/, '');
  const [art, ...rest] = h.split('/');
  const y = window.scrollY;
  // Home-Knopf leuchtet, solange die Startseite (oberste Ordnerebene) zu sehen ist
  document.getElementById('home-knopf')?.classList.toggle('aktiv', !art || (art === 'ordner' && !rest.some(Boolean)));
  if (oben && auswahl.aktiv) auswahlBeenden();
  // Neue Ansicht: Leiste erst einmal weg; Ansichten mit Bildern holen sie selbst zurück (auswaehlenKnopf)
  if (oben) { auswahlLeiste.hidden = true; document.body.classList.remove('auswahl-bereit'); }
  document.body.classList.remove('import-offen'); inhalt.ondragover = inhalt.ondrop = inhalt.ondragleave = null;
  try {
    if (art === 'import') await zeigeImport(inhalt, { setzePfad, setzeReiter, ordnerWaehlen, ordnerHref, aktualisiereZaehler: importZaehler, letzterOrdner: () => letzterOrdner });
    else if (art === 'zeit') await zeigeZeit(rest[0] || null, rest[1] ? +rest[1] : null);
    else if (art === 'dubletten' && rest[0] === 'aufraeumen') await zeigeAufraeumen();
    else if (art === 'dubletten' && rest[0] === 'archiv') await zeigeArchivAufraeumen();
    else if (art === 'dubletten') await zeigeDubletten();
    else if (art === 'papierkorb') await zeigePapierkorb();
    else if (art === 'sicherung') await zeigeSicherung(inhalt, { el, setzePfad, setzeReiter });
    else if (art === 'tags') await zeigeTags(rest[0]);
    else if (art === 'favoriten') await zeigeTags('fav');
    else if (art === 'suche') await zeigeSuche(rest.length ? decodeURIComponent(rest.join('/')) : '');
    else if (art === 'andiesemtag') await zeigeAnDiesemTag();
    else if (art === 'karte') await zeigeKarte(inhalt, { el, setzePfad, setzeReiter, holeJson, postJson, raster, titel, zahl, anzahlText,
      auswaehlenKnopf, groessenSchalter, vorschauUrl: (id) => medienUrl('vorschau', id), fokus: /^\d+$/.test(rest[0] || '') ? +rest[0] : null });
    else if (art === 'aehnlich') await zeigeAehnlich(inhalt, +rest[0] || 0, { el, setzePfad, setzeReiter, holeJson, postJson, raster, titel, zahl, anzahlText,
      auswaehlenKnopf, groessenSchalter, vorschauUrl: (id) => medienUrl('vorschau', id), zurueckZumBild: rueckwegMoeglich() });
    else await zeigeOrdner(art === 'ordner' ? dekodiere(rest.join('/')) : '');
    if (oben) { inhalt.focus({ preventScroll: true }); window.scrollTo(0, 0); }
    else window.scrollTo(0, y);
  } catch (e) {
    inhalt.replaceChildren(el('p', { class: 'hinweis', text: 'Fehler: ' + e.message }));
  }
  leisteBereit();   // Ansicht ohne Bilder (Import, Sicherung, …): untere Leiste ausblenden
  if (oben) vollbildRueckweg();   // zurück aus „Ähnliche Bilder“: wieder das Vollbild von vorher
}
// Ansicht nach einer Änderung neu laden, ohne nach oben zu springen
function neuLaden() { aktualisiereZustand().then(() => route(null, { oben: false })); }
document.addEventListener('bildband:geaendert', neuLaden);

function importZaehler(n) {
  const z = document.getElementById('import-zahl');
  z.hidden = !n; z.textContent = n > 99 ? '99+' : String(n);
}
async function aktualisiereZustand() {
  try {
    const s = await holeJson('/api/status');
    zustand.loeschenErlaubt = s.loeschen; zustand.papierkorb = s.papierkorb; zustand.lokal = s.lokal; zustand.ffmpeg = s.ffmpeg; zustand.albumFehlt = s.album_fehlt; zustand.album = s.album; importZaehler(s.eingang);
  } catch { /* egal */ }
}

// Beenden (nur am PC selbst sichtbar)
const beendenKnopf = document.getElementById('beenden');
let beendet = false;
beendenKnopf.addEventListener('click', async () => {
  if (!confirm('Bildband beenden?\n\nDer Server stoppt. Laufende Berechnungen machen beim nächsten Start dort weiter.')) return;
  try { await fetch('/api/beenden', { method: 'POST' }); } catch { /* Server schon weg */ }
  beendet = true;
  document.body.replaceChildren(el('main', { class: 'ende' },
    el('h1', { text: 'Bildband ist beendet.' }),
    el('p', {}, el('a', { class: 'knopf', href: 'bildband://start', text: 'Wieder starten' })),
    el('p', { text: 'Oder: Doppelklick auf „Bildband starten.bat“ im Bildband-Ordner. Diese Seite lädt neu, sobald Bildband wieder läuft.' })));
  document.title = 'Bildband (beendet)';
  wartenAufStart();
});

// Nach dem Beenden: neu laden, sobald der Server wieder antwortet
function wartenAufStart() {
  setTimeout(async () => {
    try { await holeJson('/api/status'); location.reload(); } catch { wartenAufStart(); }
  }, 3000);
}
let warLokal = false;

// Status anzeigen, solange der Index aufgebaut wird bzw. Fingerabdrücke berechnet werden
let indexLief = false;
let statusTimer = null;
function statusSpaeter(ms) { clearTimeout(statusTimer); statusTimer = setTimeout(pruefeStatus, ms); }   // immer nur ein Timer
async function pruefeStatus() {
  if (beendet) return;
  try {
    const s = await holeJson('/api/status');
    beendenKnopf.hidden = !s.lokal; warLokal = s.lokal;
    zustand.loeschenErlaubt = s.loeschen; zustand.papierkorb = s.papierkorb; zustand.lokal = s.lokal; zustand.ffmpeg = s.ffmpeg; zustand.albumFehlt = s.album_fehlt; zustand.album = s.album; importZaehler(s.eingang);
    if (statusEl.dataset.aus) { delete statusEl.dataset.aus; statusEl.hidden = true; route(); }   // wieder da
    if (s.index.laeuft) {
      indexLief = true; statusEl.hidden = false; statusEl.removeAttribute('title');
      statusEl.textContent = `Index: ${s.index.schritt}` + (s.index.gesamt ? ` ${zahl(s.index.fertig)}/${zahl(s.index.gesamt)}` : '');
      statusSpaeter(2000); return;
    }
    if (indexLief) {   // Index fertig: Ansicht neu laden
      indexLief = false; route(null, { oben: false });
      if (einlesenMelden) {
        einlesenMelden = false;
        const e = s.index.ergebnis;
        if (!e) meldung(s.index.schritt || 'Neu eingelesen.');
        else {
          const teile = [e.neu ? `${zahl(e.neu)} neu oder geändert` : null, e.verschoben ? `${zahl(e.verschoben)} verschoben` : null,
            e.entfernt ? `${zahl(e.entfernt)} nicht mehr da` : null].filter(Boolean);
          meldung(teile.length ? `Neu eingelesen: ${teile.join(', ')}.` : 'Neu eingelesen: keine Änderungen.');
        }
      }
    }
    const h = s.hash;
    if (h.laeuft) {
      const p = h.bytes_gesamt ? Math.floor(100 * h.bytes_fertig / h.bytes_gesamt) : 0;
      statusEl.hidden = false;
      statusEl.textContent = `Fingerabdrücke ${p} %`;
      statusEl.title = `Dubletten-Prüfung: ${zahl(h.fertig)} von ${zahl(h.gesamt)} Dateien`;
      statusSpaeter(5000); return;
    }
    statusEl.hidden = true;
    statusSpaeter(30000);   // ab und zu prüfen, ob der Server noch läuft
  } catch {
    statusEl.hidden = false; statusEl.dataset.aus = '1';
    statusEl.title = 'Der Server ist beendet. Starten mit „Bildband starten.bat“.';
    statusEl.replaceChildren('Bildband läuft nicht', warLokal ? el('a', { class: 'status-link', href: 'bildband://start', text: ' – starten' }) : '');
    beendenKnopf.hidden = true;
    statusSpaeter(5000);
  }
}

window.addEventListener('hashchange', route);
aktualisiereZustand().then(() => { route(); pruefeStatus(); });
