// Gemeinsame Aktionen: Löschen in den Papierkorb, Wiederherstellen, kurze Meldungen mit „Rückgängig“.
export const zustand = { loeschenErlaubt: false };

export async function postJson(url, daten) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(daten) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.fehler || r.statusText);
  return j;
}

// Meldung unten am Bildschirm, optional mit Knopf (z. B. „Rückgängig“)
let meldungZeit = null;
export function meldung(text, knopf = null) {
  let m = document.getElementById('meldung');
  if (!m) { m = document.createElement('div'); m.id = 'meldung'; m.className = 'meldung'; m.setAttribute('role', 'status'); document.body.append(m); }
  m.replaceChildren(document.createTextNode(text));
  if (knopf) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = knopf.text;
    b.addEventListener('click', () => { m.hidden = true; knopf.aktion(); });
    m.append(b);
  }
  m.hidden = false;
  clearTimeout(meldungZeit);
  meldungZeit = setTimeout(() => { m.hidden = true; }, knopf ? 10000 : 5000);
}

const dateienText = (n) => `${n.toLocaleString('de-DE')} ${n === 1 ? 'Datei' : 'Dateien'}`;

/** Fragt nach und verschiebt die Dateien in den Papierkorb. Liefert das Ergebnis ({ok, fehler, pids}), wenn etwas gelöscht wurde, sonst false. */
export async function loeschen(ids, beschreibung, { nachfragen = true, nachher = () => {}, archiv = [], nurMitAlbum = false } = {}) {
  if (!ids.length && !archiv.length) return false;
  if (!zustand.loeschenErlaubt) { alert('Löschen ist abgeschaltet.'); return false; }
  const b = beschreibung.trimEnd();
  const frage = b.includes('\n') ? `${b}\n\nIn den Papierkorb verschieben?` : `${b} in den Papierkorb verschieben?`;
  if (nachfragen && !confirm(`${frage}\n\n` +
    'Die Dateien kommen nach „_Archiv\\Papierkorb“ im Album-Ordner und lassen sich in Bildband wiederherstellen.')) return false;
  let erg;
  try { erg = await postJson('/api/loeschen', { ids, archiv, nur_mit_album: nurMitAlbum }); }
  catch (e) { alert('Löschen fehlgeschlagen: ' + e.message); return false; }
  if (erg.fehler.length) alert(`${erg.fehler.length} Datei(en) konnten nicht verschoben werden:\n\n` + erg.fehler.slice(0, 10).join('\n'));
  if (erg.ok) {
    const leer = erg.entfernt?.length ? ` Leer gewordener Ordner entfernt: ${erg.entfernt.map((o) => `„${o.split('\\').pop()}“`).join(', ')}.` : '';
    meldung(`${dateienText(erg.ok)} in den Papierkorb verschoben.${leer}`, {
      text: 'Rückgängig',
      aktion: async () => { await wiederherstellen(erg.pids, { leise: true }); nachher(); },
    });
  }
  return erg.ok > 0 ? erg : false;
}

export async function wiederherstellen(pids, { leise = false } = {}) {
  let erg;
  try { erg = await postJson('/api/wiederherstellen', { ids: pids }); }
  catch (e) { alert('Wiederherstellen fehlgeschlagen: ' + e.message); return 0; }
  if (erg.fehler.length) alert(`${erg.fehler.length} Datei(en) konnten nicht wiederhergestellt werden:\n\n` + erg.fehler.slice(0, 10).join('\n'));
  if (erg.ok) meldung(`${dateienText(erg.ok)} wiederhergestellt${leise ? '' : ' – wieder am alten Ort'}.`);
  return erg.ok;
}
