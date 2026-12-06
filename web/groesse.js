// Kachelgröße (Normal, Groß, Sehr groß) – eine gemeinsame Einstellung für alle Ansichten, pro Gerät im Browser gespeichert.
// Die Wahl wirkt über eine Klasse am <html>-Element auf alle Bildraster (Ordner, Zeitleiste, Tags, Dubletten, Papierkorb, Import).
import { oeffneVollbild } from './vollbild.js';

const SCHLUESSEL = 'bildband.kachelgroesse';
const ALT = 'bildband.importgroesse';   // frühere Einstellung der Importansicht wird übernommen
export const GROESSEN = [['', 'Normal'], ['gross', 'Groß'], ['riesig', 'Sehr groß']];

function gespeichert() {
  let w = '';
  try { w = localStorage.getItem(SCHLUESSEL) ?? localStorage.getItem(ALT) ?? ''; } catch { /* privat */ }
  return GROESSEN.some(([x]) => x === w) ? w : '';
}

function anwenden(wert) {
  const h = document.documentElement;
  h.classList.remove('kachel-gross', 'kachel-riesig');
  if (wert) h.classList.add('kachel-' + wert);
  // alle Schalter auf der Seite gleich stellen
  document.querySelectorAll('.groessen-schalter button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.wert === wert)));
}

/** Knopfgruppe „Normal | Groß | Sehr groß“ für den Kopfbereich einer Ansicht.
 *  Mit `dateien` (die gerade gezeigten Bilder, z. B. Ordner, Tag, Suche, Zeitleiste) kommt daneben „▶ Diashow“ dazu. */
export function groessenSchalter(dateien) {
  const gruppe = schalterGruppe();
  if (!dateien?.some((d) => d.t === 'bild')) return gruppe;
  const schau = document.createElement('button');
  schau.type = 'button'; schau.className = 'knopf klein diashow-knopf';
  schau.innerHTML = '▶<span class="diashow-text"> Diashow</span>';   // am Handy nur ▶ (Platz)
  schau.title = 'Diashow mit den hier gezeigten Bildern (Videos werden übersprungen)';
  schau.setAttribute('aria-label', 'Diashow mit den hier gezeigten Bildern');
  schau.addEventListener('click', () => oeffneVollbild(dateien, 0, { diashow: true }));
  const leiste = document.createElement('span');
  leiste.className = 'anzeige-leiste';
  leiste.append(gruppe, schau);
  return leiste;
}

function schalterGruppe() {
  const jetzt = gespeichert();
  const gruppe = document.createElement('div');
  gruppe.className = 'groessen-schalter'; gruppe.setAttribute('role', 'group'); gruppe.setAttribute('aria-label', 'Bildgröße');
  for (const [wert, text] of GROESSEN) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'knopf klein'; b.textContent = text; b.dataset.wert = wert;
    b.setAttribute('aria-pressed', String(wert === jetzt));
    b.addEventListener('click', () => {
      anwenden(wert);
      try { localStorage.setItem(SCHLUESSEL, wert); } catch { /* privat */ }
    });
    gruppe.append(b);
  }
  return gruppe;
}

anwenden(gespeichert());   // gleich beim Laden, damit die Raster nicht erst springen
