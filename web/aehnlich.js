// Ähnliche Bilder zu einem Bild (aus dem Vollbild): sucht im ganzen Album nach optisch ähnlichen Aufnahmen.
// Beim ersten Mal berechnet der Server für jedes Bild einen Fingerabdruck (dauert etwas); danach geht es schnell.
export async function zeigeAehnlich(inhalt, id, { el, setzePfad, setzeReiter, holeJson, postJson, raster, titel, zahl, anzahlText, auswaehlenKnopf, groessenSchalter, zurueckZumBild = false }) {
  // Kam die Suche aus dem Vollbild, führt dieser Knopf (wie „Zurück“) genau dorthin zurück
  const zurueck = zurueckZumBild ? el('button', { type: 'button', class: 'knopf klein', text: '← Zurück zum Bild',
    title: 'Zurück zur Einzelbildansicht, aus der die Suche kam', onclick: () => history.back() }) : null;
  setzeReiter(null); setzePfad([{ name: 'Ähnliche Bilder' }]);
  if (!id) { inhalt.replaceChildren(titel('Ähnliche Bilder', null), el('p', { class: 'hinweis', text: 'Kein Bild angegeben.' })); return; }
  const [ref] = await postJson('/api/dateien/liste', { ids: [id] });
  if (!ref) { inhalt.replaceChildren(titel('Ähnliche Bilder', null), el('p', { class: 'hinweis', text: 'Dieses Bild gibt es nicht mehr im Album.' })); return; }

  const stand = el('p', { class: 'hinweis', role: 'status', text: 'Ähnliche Bilder werden gesucht …' });
  const balken = el('progress', { class: 'aehnlich-balken', max: '1', value: '0' });
  const kopf = el('section', { class: 'aehnlich-kopf' },
    el('h2', { text: 'Ausgangsbild' }), raster([ref]));
  const unten = el('div', { class: 'aehnlich-treffer' }, stand, balken);
  inhalt.replaceChildren(titel('Ähnliche Bilder', null, zurueck), kopf, unten);
  // „Alle auswählen“ soll nur die Treffer erfassen, nicht das Ausgangsbild
  kopf.querySelectorAll('.kachel[data-id]').forEach((k) => k.removeAttribute('data-id'));

  let z;
  try { z = await holeJson(`/api/aehnlich?id=${id}&start=1`); }
  catch (e) { stand.textContent = e.message; balken.remove(); return; }
  while (z.laeuft || (!z.ergebnis && !z.fehler)) {
    if (!unten.isConnected) return;   // inzwischen woanders hin gewechselt
    if (z.gesamt) {
      stand.textContent = `Bilder werden verglichen … ${zahl(z.fertig)} von ${zahl(z.gesamt)}. ` +
        'Das ist nur beim ersten Mal nötig, danach geht die Suche schnell.';
      balken.max = String(z.gesamt); balken.value = String(z.fertig);
    }
    await new Promise((r) => setTimeout(r, 1000));
    try { z = await holeJson(`/api/aehnlich?id=${id}`); }
    catch { continue; }
    if (!z.laeuft && !z.ergebnis && !z.fehler) {   // Lauf war für ein anderes Bild: für dieses neu starten
      try { z = await holeJson(`/api/aehnlich?id=${id}&start=1`); } catch { /* beim nächsten Durchgang erneut */ }
    }
  }
  if (!unten.isConnected) return;
  balken.remove();
  if (z.fehler) { stand.textContent = `Die Suche hat nicht geklappt: ${z.fehler}`; return; }
  const ids = z.ergebnis.map((t) => t.id);
  if (!ids.length) {
    stand.textContent = 'Keine ähnlichen Bilder gefunden. (Genau gleiche Kopien zeigt die Seite „Dubletten“.)';
    return;
  }
  const rang = new Map(ids.map((x, i) => [x, i]));
  const dateien = (await postJson('/api/dateien/liste', { ids })).sort((a, b) => rang.get(a.id) - rang.get(b.id));
  unten.replaceChildren(
    el('div', { class: 'titelzeile' }, el('h2', { text: 'Ähnlich' }), el('span', { class: 'zahl', text: anzahlText(dateien.length) }),
      el('span', { class: 'titel-knoepfe' }, groessenSchalter(dateien), auswaehlenKnopf())),
    el('p', { class: 'hinweis klein', text: 'Die ähnlichsten zuerst. Genau gleiche Kopien stehen nicht hier, sondern unter „Dubletten“.' }),
    raster(dateien));
}
