// Ansicht „Import“ (M5): Bilder in den Eingang holen, auswählen und ins Album übernehmen.
import { zustand, postJson, meldung } from './aktionen.js';
import { alleTags } from './tags.js';
import { groessenSchalter } from './groesse.js';   // Kachelgröße: gemeinsam mit allen anderen Ansichten

const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const zahl = (n) => n.toLocaleString('de-DE');
const dateien = (n) => `${zahl(n)} ${n === 1 ? 'Datei' : 'Dateien'}`;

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

async function holeJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).fehler || r.statusText);
  return r.json();
}

const heute = (minusTage = 0) => { const d = new Date(Date.now() - minusTage * 864e5); return d.toISOString().slice(0, 10); };

// ---------- Hochladen (Browser: Datei-Auswahl bzw. Ziehen & Ablegen) ----------
let hochladenLaeuft = false;
// Gleiche Endungen wie kern/index.py (BILD | VIDEO); alles andere (.AAE, Thumbs.db …) wird beim Ablegen still übergangen
const MEDIEN = /\.(jpe?g|png|gif|bmp|webp|hei[cf]|tiff?|mp4|mov|m4v|avi|mpe?g|wmv|3gp|mkv|webm|mts)$/i;
const istMedium = (f) => MEDIEN.test(f.name);

// Abgelegten Eintrag (Datei oder Ordner) rekursiv in Dateien auflösen; versteckte Ordner („.xyz“) überspringen
async function sammle(eintrag, ziel) {
  if (eintrag.isFile) {
    ziel.push(await new Promise((ok, fehl) => eintrag.file(ok, fehl)));
  } else if (eintrag.isDirectory && !eintrag.name.startsWith('.')) {
    const leser = eintrag.createReader();
    for (;;) {   // readEntries liefert in Portionen (meist 100), bis eine leere kommt
      const teil = await new Promise((ok, fehl) => leser.readEntries(ok, fehl));
      if (!teil.length) break;
      for (const k of teil) await sammle(k, ziel);
    }
  }
}

async function hochladen(liste, fortschritt, uebergangen = 0) {
  const files = [...liste];
  if (!files.length || hochladenLaeuft) return;
  hochladenLaeuft = true;
  let neu = 0, doppelt = 0; const fehler = [];
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      fortschritt(`Wird übertragen … ${zahl(i + 1)} / ${zahl(files.length)}`);
      try {
        const r = await fetch(`/api/eingang/hochladen?name=${encodeURIComponent(f.name)}&mtime=${f.lastModified || ''}`,
          { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream' } });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.fehler || r.statusText);
        if (j.stand === 'neu') neu++; else if (j.stand === 'doppelt') doppelt++;
      } catch (e) { fehler.push(`${f.name}: ${e.message}`); }
    }
  } finally { hochladenLaeuft = false; fortschritt(''); }
  meldung(`${dateien(neu)} im Eingang` + (doppelt ? `, ${zahl(doppelt)} waren schon da` : '')
    + (uebergangen ? `, ${zahl(uebergangen)} Nebendatei(en) wie .AAE übergangen` : '') + '.');
  if (fehler.length) alert(`${fehler.length} Datei(en) konnten nicht übertragen werden:\n\n` + fehler.slice(0, 10).join('\n'));
}

// ---------- Großansicht eines Eingangs-Bildes ----------
function grossAnsehen(d) {
  const medium = d.t === 'video'
    ? el('video', { src: `/eingang/original/${d.id}`, controls: true, autoplay: true, playsinline: true })
    : el('img', { src: `/eingang/anzeige/${d.id}`, alt: d.n });
  const dlg = el('dialog', { class: 'import-gross', onclick: (e) => { if (e.target === dlg || e.target === medium) dlg.close(); } },
    medium, el('div', { class: 'import-gross-text', text: `${d.n} · ${d.d ? d.d.slice(0, 16) : 'ohne Datum'}` }),
    el('button', { class: 'vb-knopf import-gross-zu', type: 'button', 'aria-label': 'Schließen', text: '✕', onclick: () => dlg.close() }));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

// ---------- Import-Dialog: wohin, mit welchen Tags ----------
async function importDialog(anzahl, info, ordnerWaehlen, vorschlag = '') {
  const tags = await alleTags();
  return new Promise((fertig) => {
    const wahl = { art: 'import', ordner: '', basis_bild: info.basis_bild, basis_video: info.basis_video };
    const gewaehlteTags = new Set();
    const radio = (wert, text, ...mehr) => el('label', { class: 'import-option' },
      el('input', { type: 'radio', name: 'import-art', value: wert, checked: wert === 'import', onchange: () => { wahl.art = wert; pruefen(); } }),
      el('span', {}, el('strong', { text }), ...mehr));
    const ordnerText = (o) => el('code', { text: o || 'Album' });

    const basisBild = el('span', {}, ordnerText(wahl.basis_bild));
    const basisVideo = el('span', {}, ordnerText(wahl.basis_video));
    const zielOrdner = el('span', { class: 'gedimmt', text: 'noch keiner gewählt' });
    const aendern = (feld, anzeige) => el('button', { class: 'link-knopf', type: 'button', text: 'ändern …', onclick: async () => {
      const o = await ordnerWaehlen('Grundordner wählen', (p) => p !== '', { start: wahl[feld] });
      if (o != null) { wahl[feld] = o; anzeige.replaceChildren(ordnerText(o)); }
    } });
    const ordnerSetzen = (o) => {
      wahl.ordner = o; zielOrdner.className = ''; zielOrdner.replaceChildren(ordnerText(o));
      dlg.querySelector('input[value=ordner]').checked = true; wahl.art = 'ordner'; pruefen();
    };

    // Mehrere Tags: bestehende antippen, neue eintippen (Enter, „＋“ oder Komma trennt) – jeder wird ein eigenes Etikett
    const chipsBox = el('div', { class: 'tag-chips' });
    const neueTags = new Set();
    const chipUmschalten = (c, an) => { c.classList.toggle('gewaehlt', an); c.setAttribute('aria-pressed', an); };
    const neuerTag = el('input', { type: 'text', placeholder: 'neue Tags, z. B. Weihnachten, Familie', 'aria-label': 'Neue Tags', class: 'import-tag-neu', enterkeyhint: 'done',
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); tagsUebernehmen(); } },
      oninput: () => { if (neuerTag.value.includes(',')) tagsUebernehmen(); } });
    const tagsUebernehmen = () => {
      for (const roh of neuerTag.value.split(',')) {
        const name = roh.trim().replace(/\s+/g, ' ');
        if (!name) continue;
        const alt = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
        if (alt) {   // gibt es schon: einfach auswählen
          gewaehlteTags.add(alt.id); chipUmschalten(chipsBox.querySelector(`[data-tag="${alt.id}"]`), true); continue;
        }
        if ([...neueTags].some((n) => n.toLowerCase() === name.toLowerCase())) continue;
        neueTags.add(name);
        const c = el('button', { type: 'button', class: 'tag-chip gewaehlt neu', 'aria-pressed': 'true', title: 'neuer Tag – antippen entfernt ihn', onclick: () => { neueTags.delete(name); c.remove(); } },
          name, el('span', { class: 'tag-zahl', 'aria-hidden': 'true', text: '✕' }));
        chipsBox.append(c);
      }
      neuerTag.value = '';
    };
    const los = el('button', { class: 'knopf haupt', type: 'button', text: `${dateien(anzahl)} importieren`, onclick: () => {
      tagsUebernehmen();   // noch nicht übernommener Text im Feld zählt mit
      ergebnis = { ...wahl, tag_ids: [...gewaehlteTags], neue_tags: [...neueTags] }; dlg.close();
    } });
    const pruefen = () => { los.disabled = wahl.art === 'ordner' && !wahl.ordner; };
    let ergebnis = null;

    const dlg = el('dialog', { class: 'dialog' },
      el('h2', { text: `${dateien(anzahl)} ins Album übernehmen` }),
      radio('import', `In den Ordner „${info.import_ordner}“`,
        el('small', { text: 'Standard. Dort sortierst du später in Ruhe: auswählen, „Verschieben …“ oder löschen.' })),
      radio('datum', 'Nach Datum vorsortieren',
        el('small', {}, 'Bilder nach ', basisBild, ' \\ Jahr \\ Jahr-Monat ', aendern('basis_bild', basisBild)),
        el('small', {}, 'Videos nach ', basisVideo, ' \\ Jahr \\ Jahr-Monat ', aendern('basis_video', basisVideo))),
      radio('ordner', 'In diesen Ordner',
        el('small', {}, zielOrdner, ' ',
          el('button', { class: 'link-knopf', type: 'button', text: 'wählen oder neu anlegen …', onclick: async () => {
            const o = await ordnerWaehlen('Zielordner wählen', (p) => p !== '', { start: wahl.ordner || undefined }); if (o != null) ordnerSetzen(o);
          } }))),
      el('h3', { class: 'import-unter', text: 'Tags vergeben (optional, beliebig viele)' }),
      chipsBox,
      el('div', { class: 'import-tag-zeile' }, neuerTag,
        el('button', { class: 'knopf klein', type: 'button', text: '＋', 'aria-label': 'Tag hinzufügen', onclick: tagsUebernehmen })),
      el('p', { class: 'hinweis klein', text: 'Kopiert wird geprüft (Prüfsumme). Was schon im Album liegt, wird nicht noch einmal kopiert. Die Dateien bekommen Namen nach Aufnahmezeit, z. B. 2026-12-04_14-30-12.jpg.' }),
      el('div', { class: 'dialog-knoepfe' }, el('button', { class: 'knopf', type: 'button', text: 'Abbrechen', onclick: () => dlg.close() }), los));
    chipsBox.append(...tags.map((t) => {
      const c = el('button', { type: 'button', class: 'tag-chip', 'data-tag': t.id, style: `--tagfarbe:${t.farbe || '#a8b4c4'}`, 'aria-pressed': 'false', text: t.name,
        onclick: () => {
          if (gewaehlteTags.has(t.id)) gewaehlteTags.delete(t.id); else gewaehlteTags.add(t.id);
          chipUmschalten(c, gewaehlteTags.has(t.id));
        } });
      return c;
    }));
    dlg.addEventListener('close', () => { dlg.remove(); fertig(ergebnis); });
    document.body.append(dlg);
    if (vorschlag) ordnerSetzen(vorschlag);   // zuletzt im Album geöffneter Ordner ist vorgewählt
    pruefen(); dlg.showModal();
  });
}

// ---------- Auf dem Smartphone löschen (iPhone oder Android, per USB) ----------
const ENDGUELTIG = 'Achtung: Das Löschen über USB ist endgültig – die Bilder landen NICHT im Papierkorb des Smartphones ' +
  '(iPhone: „Zuletzt gelöscht“). Werden die Fotos in einer Cloud abgeglichen (z. B. iCloud-Fotos, Google Fotos), ' +
  'verschwinden sie womöglich auch dort und von deinen anderen Geräten.';
const iphoneWarnung = (n) => `${dateien(n)} auf dem Smartphone löschen?\n\n` +
  'Gelöscht wird nur, was per USB geholt wurde und nachweislich (Prüfsumme) im Album liegt.\n\n' + ENDGUELTIG + '\n\n' +
  'Das Smartphone muss angeschlossen und entsperrt sein.';

async function iphoneLoeschenStarten(hashes) {
  try {
    // Nach einem Import (hashes gesetzt): läuft am Smartphone noch etwas, merkt der Server das Löschen vor und startet es danach
    const e = await postJson('/api/eingang/iphone_loeschen', hashes ? { hashes, vormerken: true } : {});
    if (e.anzahl) meldung(`${dateien(e.anzahl)} werden auf dem ${geraetWort} gelöscht …`);
    else if (e.vorgemerkt) meldung(`${dateien(e.vorgemerkt)} zum Löschen vorgemerkt. Bildband löscht sie auf dem ${geraetWort}, sobald der laufende Vorgang fertig ist.`);
    return e.anzahl || e.vorgemerkt || 0;
  } catch (e) { alert(e.message); return 0; }
}

// Kästchen „Nach dem Import auf dem iPhone löschen“ (oben beim USB-Abruf und in der Eingangsleiste; beide teilen den Zustand)
function loeschenKaestchen(titel) {
  const box = el('input', { type: 'checkbox', checked: nachImportLoeschen, onchange: () => {
    if (box.checked && !confirm('Nach dem Import auf dem Smartphone löschen?\n\n' +
      'Gilt für Bilder, die per USB vom Smartphone geholt wurden. Gelöscht wird erst, wenn die Kopie im Album per Prüfsumme bestätigt ist.\n\n' +
      ENDGUELTIG)) box.checked = false;
    nachImportLoeschen = box.checked;
    for (const b of document.querySelectorAll('.import-kaestchen input')) b.checked = box.checked;   // beide Kästchen gleich
    postJson('/api/eingang/einstellung', { iphone_nach_import_loeschen: box.checked })
      .catch((e) => alert(`Einstellung nicht gespeichert: ${e.message}`));
  } });
  return el('label', { class: 'import-kaestchen', title: titel }, box, el('span', { class: 'kaestchen-text', text: `Nach dem Import auf dem ${geraetWort} löschen` }));
}

// Angeschlossenes Gerät beim Namen nennen: „iPhone“, „iPad“ oder der Modellname (Android); ohne Gerät neutral „Smartphone“
let geraetWort = 'Smartphone';
let seitGewaehlt = '';   // „Aufnahmen ab“, wie zuletzt auf dieser Seite gewählt
// Immer der Name, den das Gerät selbst meldet (bei Android ggf. „MTP-USB-Gerät“); nur „Apple “ wird gekürzt
const kurzName = (name) => !name ? 'Smartphone' : /iphone/i.test(name) ? 'iPhone' : /ipad/i.test(name) ? 'iPad' : name.replace(/^Apple\s+/i, '');

// Läuft gerade ein Import (gesteuert von dieser Seite)? Dann kein zweiter Start und Warnung beim Neuladen/Schließen.
let importLaeuft = false;
const warnen = (e) => { e.preventDefault(); e.returnValue = ''; };

// ---------- Die Ansicht ----------
let iphoneUhr = null;
let nachImportLoeschen = false;   // Kästchen „Nach dem Import auf dem iPhone löschen“
const gewaehlt = new Set();   // bleibt beim Neuaufbau der Ansicht erhalten (z. B. während eines Abrufs)
let serien = null;   // Ergebnis von „Ähnliche Bilder finden“: [{ids, beste}], bleibt bis zum nächsten Suchen oder Ausblenden
export async function zeigeImport(inhalt, ctx) {
  const { setzePfad, setzeReiter, ordnerWaehlen, ordnerHref, aktualisiereZaehler } = ctx;
  setzeReiter(''); setzePfad([{ name: 'Import' }]);
  clearTimeout(iphoneUhr);
  const info = await holeJson('/api/eingang');
  const liste = info.dateien;
  nachImportLoeschen = !!info.iphone_nach_import_loeschen;   // gespeicherter Zustand des Kästchens (bleibt nach Neustart)
  aktualisiereZaehler(liste.length);
  const da = new Set(liste.map((d) => d.id));
  for (const id of [...gewaehlt]) if (!da.has(id)) gewaehlt.delete(id);
  const y = window.scrollY;
  // Neu aufbauen (Auswahl und Scrollposition bleiben); nur solange „Import“ offen ist
  const neuLaden = async () => {
    if (!location.hash.startsWith('#/import')) return;
    await zeigeImport(inhalt, ctx); window.scrollTo(0, y);
  };

  // --- Hinzufügen ---
  const fortschritt = el('span', { class: 'import-fortschritt', role: 'status' });
  const datei = el('input', { type: 'file', multiple: true, accept: 'image/*,video/*', class: 'unsichtbar',
    onchange: async () => { await hochladen(datei.files, (t) => { fortschritt.textContent = t; }); datei.value = ''; zeigeImport(inhalt, ctx); } });
  // Zwei klar getrennte Wege: links Ablegen/Auswählen, rechts (nur am PC) USB-Abruf
  const ablage = el('section', { class: 'import-karte import-ablage', 'aria-label': 'Dateien oder Ordner hinzufügen' },
    el('div', { class: 'ablage-feld', onclick: (e) => { if (!e.target.closest('button')) datei.click(); } },
      el('div', { class: 'ablage-symbol', 'aria-hidden': 'true', text: '📂' }),
      el('p', { class: 'ablage-titel nur-maus', text: 'Ordner oder Dateien hierher ziehen' }),
      el('p', { class: 'hinweis klein nur-maus', text: 'Auch ganze Ordner samt Unterordnern. Nebendateien wie .AAE werden übergangen.' }),
      el('p', { class: 'ablage-oder nur-maus', text: 'oder' }),
      el('button', { class: 'knopf haupt', type: 'button', text: '📷 Bilder auswählen …', onclick: () => datei.click() }), datei,
      el('p', { class: 'hinweis klein nur-touch', text: 'Am Smartphone (iPhone oder Android): Bildband im Browser öffnen, hier tippen und in der Fotoauswahl die gewünschten Bilder antippen.' })),
    fortschritt);
  const usb = el('section', { class: 'import-karte import-usb', 'aria-label': 'Per USB-Kabel vom Smartphone holen' },
    el('h2', { class: 'import-karte-titel', text: '🔌 Per USB-Kabel vom Smartphone' }));
  const hinzu = el('div', { class: 'import-wege' }, ablage);

  const iz = info.iphone;
  if (zustand.lokal || iz.laeuft || iz.ende || (info.iphone_sicher && zustand.loeschenErlaubt)) {   // USB-Abruf nur am PC; Stand überall
    // Das gewählte Datum bleibt stehen, solange die Seite offen ist (auch während Abruf und Neuaufbau); erst beim Neuladen wieder vorbelegt
    const seit = el('input', { type: 'date', value: seitGewaehlt || info.iphone_zuletzt || heute(30), max: heute(), 'aria-label': 'Aufnahmen ab',
      onchange: () => { seitGewaehlt = seit.value; } });
    const stand = el('p', { class: 'hinweis klein', role: 'status' });
    // Ohne erkanntes Gerät: das zuletzt verwendete (auch Android), sonst neutral „Smartphone“
    const zuletzt = kurzName(info.smartphone_name);
    if (iz.laeuft && iz.geraet) geraetWort = kurzName(iz.geraet);
    else if (geraetWort === 'Smartphone') geraetWort = zuletzt;
    const knopf = el('button', { class: 'knopf', type: 'button', text: `🔌 Vom ${geraetWort} holen (USB)`, disabled: iz.laeuft,
      title: 'iPhone oder Android-Smartphone per Kabel', onclick: async () => {
      seitGewaehlt = seit.value;
      try { await postJson('/api/eingang/iphone', { seit: seit.value }); zeigeImport(inhalt, ctx); }
      catch (e) { alert(e.message); }
    } });
    // Aufräumen: alles, was per USB geholt wurde und sicher im Album liegt, auf dem iPhone löschen
    const aufraeumen = info.iphone_sicher && zustand.loeschenErlaubt && !iz.laeuft
      ? el('button', { class: 'knopf gefahr', type: 'button', text: `🗑 Auf dem ${geraetWort} löschen (${zahl(info.iphone_sicher)} sicher im Album) …`, onclick: async () => {
        if (!confirm(iphoneWarnung(info.iphone_sicher))) return;
        await iphoneLoeschenStarten(null); zeigeImport(inhalt, ctx);
      } }) : null;
    const balken = el('progress', { class: 'iphone-balken', max: 100, value: 0, hidden: !iz.laeuft });
    const prozent = el('span', { class: 'iphone-prozent', hidden: !iz.laeuft });
    if (iz.laeuft) {
      const zeige = (z) => {
        stand.textContent = z.art === 'loeschen'
          ? `Auf ${z.geraet ? `„${z.geraet}“` : 'dem Smartphone'} löschen … ${zahl(z.fertig)} / ${zahl(z.gesamt)} · ${zahl(z.geloescht)} gelöscht`
          : `${z.schritt}` + (z.gesamt ? ` ${zahl(z.fertig)} / ${zahl(z.gesamt)} · ${zahl(z.neu)} neu im Eingang` : '');
        // Balken: erst die Suche (Ordner i von n), dann das Holen bzw. Löschen (fertig von gesamt)
        const m = /Ordner (\d+) von (\d+)/.exec(z.schritt || '');
        const [a, b, phase] = z.gesamt ? [z.fertig, z.gesamt, z.art === 'loeschen' ? 'Löschen' : 'Holen']
          : m ? [Number(m[1]) - 1, Number(m[2]), 'Suche'] : [0, 0, 'Suche'];
        const p = b ? Math.min(100, Math.round(a * 100 / b)) : 0;
        balken.value = p; prozent.textContent = `${phase}: ${p} %`;
      };
      zeige(iz);
      // Während des Abrufs nur den Stand aktualisieren; neu aufbauen erst, wenn neue Dateien da sind oder der Abruf endet
      const beobachten = async () => {
        if (!location.hash.startsWith('#/import') || !stand.isConnected) return;
        try {
          const s = await holeJson('/api/status');
          if (!s.iphone.laeuft || s.eingang !== liste.length) return neuLaden();
          zeige(s.iphone);
        } catch { /* Server kurz nicht erreichbar */ }
        iphoneUhr = setTimeout(beobachten, 3000);
      };
      iphoneUhr = setTimeout(beobachten, 3000);
    } else if (iz.ende) {
      const was = iz.art === 'loeschen' ? `Löschen um ${iz.ende}` : `Abruf um ${iz.ende}`;
      stand.textContent = iz.fehler ? `${was}: ${iz.fehler}`
        : iz.art === 'loeschen' ? `${was} fertig: ${dateien(iz.geloescht)} auf ${iz.geraet ? `„${iz.geraet}“` : 'dem Smartphone'} gelöscht.`
        : `${was} fertig: ${dateien(iz.neu)} neu geholt${iz.geraet ? ` von „${iz.geraet}“` : ''}.`;
      if (iz.fehler) stand.classList.add('fehler');
    } else {
      stand.textContent = 'Smartphone per Kabel anschließen und entsperren. iPhone: bei Bedarf „Vertrauen“ antippen. Android: in der USB-Meldung „Dateiübertragung“ wählen. ' +
        'Geholt werden nur Aufnahmen, die Bildband noch nicht geholt hat.';
    }
    hinzu.append(usb);
    usb.append(...[zustand.lokal ? el('div', { class: 'import-iphone' }, knopf, el('label', {}, 'Aufnahmen ab ', seit),
        zustand.loeschenErlaubt ? loeschenKaestchen('Gilt für den nächsten Import von Bildern, die per USB vom Smartphone geholt wurden') : null) : null,
      aufraeumen ? el('div', { class: 'import-iphone' }, aufraeumen) : null,
      el('div', { class: 'iphone-fortschritt' }, balken, prozent), stand].filter(Boolean));   // append würde null als Text „null“ zeigen
    // Im Hintergrund nachsehen, welches Gerät angeschlossen ist, und die Knöpfe danach beschriften (dauert etwa 1 s)
    if (zustand.lokal && !iz.laeuft) {
      holeJson('/api/eingang/geraet').then(({ name }) => {
        const wort = name ? kurzName(name) : zuletzt;
        if (name && !iz.ende) stand.textContent = `${name} ist angeschlossen. Entsperrt lassen, dann „Vom ${wort} holen“. Geholt werden nur Aufnahmen, die Bildband noch nicht geholt hat.`;
        if (wort === geraetWort) return;
        geraetWort = wort;
        knopf.textContent = `🔌 Vom ${wort} holen (USB)`;
        if (aufraeumen) aufraeumen.textContent = `🗑 Auf dem ${wort} löschen (${zahl(info.iphone_sicher)} sicher im Album) …`;
        for (const s of document.querySelectorAll('.import-kaestchen .kaestchen-text')) s.textContent = `Nach dem Import auf dem ${wort} löschen`;
      }).catch(() => { /* ohne Antwort bleibt es bei „Smartphone“ */ });
    }
  }

  // Ziehen & Ablegen am PC
  inhalt.ondragover = (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); inhalt.classList.add('ablegen'); } };
  inhalt.ondragleave = (e) => { if (e.target === inhalt) inhalt.classList.remove('ablegen'); };
  inhalt.ondrop = async (e) => {
    e.preventDefault(); inhalt.classList.remove('ablegen');
    if (hochladenLaeuft) return;
    // Einträge sofort greifen (nach dem ersten await ist dataTransfer leer); Ordner werden rekursiv gelesen
    const eintraege = [...(e.dataTransfer.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    let files;
    if (eintraege.length) {
      fortschritt.textContent = 'Ordner werden gelesen …';
      const gefunden = [];
      try { for (const en of eintraege) await sammle(en, gefunden); }
      catch (err) { fortschritt.textContent = ''; alert(`Ordner ließ sich nicht lesen: ${err.message}`); return; }
      files = gefunden;
    } else files = [...e.dataTransfer.files];
    const medien = files.filter(istMedium), weg = files.length - medien.length;
    if (!medien.length) { fortschritt.textContent = ''; meldung('Keine Bilder oder Videos gefunden.'); return; }
    await hochladen(medien, (t) => { fortschritt.textContent = t; }, weg); zeigeImport(inhalt, ctx);
  };

  // Zurücksetzen: Bildbands Arbeitsreste in daten\ aufräumen (nur am PC; das Album bleibt unberührt)
  const resetKnopf = zustand.lokal ? el('button', { class: 'knopf klein', type: 'button', text: '🧹 Import zurücksetzen …', disabled: iz.laeuft,
    title: iz.laeuft ? 'Geht, sobald der laufende Vorgang am Smartphone fertig ist' : 'Reste von abgebrochenen Übertragungen und alte Meldungen entfernen. Das Album bleibt unverändert.',
    onclick: async () => {
      if (importLaeuft || hochladenLaeuft) { alert('Es läuft gerade ein Import bzw. eine Übertragung. Bitte warten, bis sie fertig ist.'); return; }
      if (!confirm('Import zurücksetzen?\n\nBildband entfernt seine eigenen Arbeitsreste im Ordner „daten“: halbe Übertragungen, ' +
        'Zwischenkopien vom Smartphone, verwaiste Vorschaubilder und die letzte Fehlermeldung.\n\n' +
        (liste.length ? `Die ${dateien(liste.length)} im Eingang bleiben. ` : '') + 'Im Album ändert sich nichts.')) return;
      let vergessen = false;
      if (info.iphone_sicher) vergessen = confirm(`Auch die Liste „${zahl(info.iphone_sicher)} sicher im Album“ vergessen?\n\n` +
        'Das sind Fotos, die schon im Album liegen und die Bildband noch auf dem Smartphone löschen würde (auch von früher angeschlossenen Geräten). ' +
        'Vergessen heißt: Bildband löscht sie dort nicht mehr. Die Fotos bleiben auf dem Smartphone; löschen kannst du sie dann in der Fotos- bzw. Galerie-App. ' +
        'Bereits Geholtes holt Bildband trotzdem nicht noch einmal.\n\nOK = vergessen, Abbrechen = Liste behalten');
      try {
        const e = await postJson('/api/eingang/zuruecksetzen', { vergessen });
        const mb = (e.bytes / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 });
        meldung(`Import zurückgesetzt: ${zahl(e.dateien)} Restdatei(en) entfernt (${mb} MB)` +
          (e.vergessen ? `, Liste mit ${zahl(e.vergessen)} Fotos vergessen` : '') + '.');
      } catch (err) { alert(err.message); }
      zeigeImport(inhalt, ctx);
    } }) : null;
  const kopf = el('div', { class: 'titelzeile' }, el('h1', { text: 'Import' }),
    el('span', { class: 'zahl', text: liste.length ? `${dateien(liste.length)} im Eingang` : 'Eingang leer' }),
    resetKnopf ? el('span', { class: 'titel-knoepfe' }, resetKnopf) : null);
  if (!liste.length) {
    inhalt.replaceChildren(kopf, hinzu, el('p', { class: 'hinweis', text: 'Im Eingang liegt nichts. Hole Bilder mit einem der Knöpfe oben. Erst wenn du sie auswählst und „Importieren“ tippst, kommen sie ins Album.' }));
    return;
  }

  // --- Eingang: auswählen ---
  const schon = liste.filter((d) => d.a).length;
  const leiste = el('div', { class: 'auswahl-leiste import-leiste' });
  const text = el('span');
  const importKnopf = el('button', { class: 'knopf haupt', type: 'button', text: 'Importieren …' });
  const wegKnopf = el('button', { class: 'knopf gefahr', type: 'button', text: 'Verwerfen' });
  const archivKnopf = el('button', { class: 'knopf', type: 'button', text: '🗄 Ins Archiv …', hidden: !zustand.loeschenErlaubt,
    title: 'Ausgewählte Bilder nicht ins Album, sondern nach _Archiv\\Duplikate\\Serien legen' });
  const aufhebenKnopf = el('button', { class: 'knopf', type: 'button', text: '✕ Auswahl aufheben', onclick: () => alle(() => false) });
  leiste.append(text, aufhebenKnopf, importKnopf, archivKnopf, wegKnopf);
  const kacheln = new Map();
  const zaehlen = () => {
    text.textContent = `${zahl(gewaehlt.size)} von ${zahl(liste.length)} ausgewählt`;
    aufhebenKnopf.hidden = !gewaehlt.size;
    importKnopf.disabled = wegKnopf.disabled = archivKnopf.disabled = !gewaehlt.size;
    importKnopf.disabled ||= !zustand.loeschenErlaubt;
  };

  // Serien: nur Einträge, die noch im Eingang liegen; je Datei Nummer der Serie, Stelle und ob sie die schärfste ist
  if (serien) serien = serien.map((s) => ({ ...s, ids: s.ids.filter((id) => da.has(id)) })).filter((s) => s.ids.length > 1);
  const inSerie = new Map();
  (serien || []).forEach((s, nr) => s.ids.forEach((id, i) => inSerie.set(id, { nr: nr + 1, pos: i + 1, n: s.ids.length, beste: id === s.beste })));
  const setze = (id, an) => {
    if (an) gewaehlt.add(id); else gewaehlt.delete(id);
    const k = kacheln.get(id); k.classList.toggle('gewaehlt', an); k.setAttribute('aria-pressed', an);
  };
  const raster = el('div', { class: 'raster' });
  let letzterMonat = null;
  for (const d of liste) {
    const m = d.d ? d.d.slice(0, 7) : 'ohne';
    if (m !== letzterMonat) {
      letzterMonat = m;
      raster.append(el('div', { class: 'monatskopf', text: m === 'ohne' ? 'ohne Datum' : `${MONATE[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}` }));
    }
    const img = el('img', { src: `/eingang/vorschau/${d.id}`, alt: d.n, loading: 'lazy', decoding: 'async', draggable: 'false' });
    img.addEventListener('load', () => img.classList.add('da'), { once: true });
    img.addEventListener('error', () => img.classList.add('da'), { once: true });
    const s = inSerie.get(d.id);
    const k = el('button', { class: 'kachel' + (gewaehlt.has(d.id) ? ' gewaehlt' : '') + (s ? ` in-serie serie-${s.nr % 2 ? 'a' : 'b'}` : ''),
      type: 'button', 'aria-pressed': String(gewaehlt.has(d.id)),
      title: d.n + (d.a ? `\nliegt schon im Album (${d.a})` : '') + (s ? `\nSerie ${s.nr}: Bild ${s.pos} von ${s.n}${s.beste ? ' – das schärfste' : ''}` : ''),
      onclick: (e) => { if (e.target.closest('.lupe')) return grossAnsehen(d); setze(d.id, !gewaehlt.has(d.id)); zaehlen(); } },
      img,
      d.t === 'video' ? el('span', { class: 'video', text: '▶ Video' }) : null,
      d.a ? el('span', { class: 'schon', text: 'schon im Album' }) : null,
      s ? el('span', { class: 'serie-marke' + (s.beste ? ' beste' : ''), text: (s.beste ? '★ ' : '') + `Serie ${s.nr} · ${s.pos}/${s.n}` }) : null,
      el('span', { class: 'lupe', title: 'Groß ansehen', 'aria-label': 'Groß ansehen', text: '🔍' }),
      el('span', { class: 'haken', 'aria-hidden': 'true', text: '✓' }));
    kacheln.set(d.id, k); raster.append(k);
  }
  const alle = (filter) => { for (const d of liste) setze(d.id, filter(d)); zaehlen(); };

  // Kästchen „Nach dem Import auf dem iPhone löschen“ – nur, wenn per USB geholte Bilder im Eingang liegen
  const vomIphone = liste.filter((d) => d.i).length;
  const iphoneKaestchen = vomIphone && zustand.loeschenErlaubt
    ? loeschenKaestchen(`${zahl(vomIphone)} Bilder im Eingang stammen per USB vom Smartphone`) : null;

  if (importLaeuft) {   // Ansicht wurde während eines Imports neu aufgebaut: kein zweiter Start, Fortschritt zeigt die Meldung
    importKnopf.disabled = archivKnopf.disabled = wegKnopf.disabled = true;
    importKnopf.textContent = 'Import läuft …';
  }
  importKnopf.addEventListener('click', async () => {
    if (importLaeuft) { alert('Es läuft schon ein Import. Bitte warten, bis er fertig ist.'); return; }
    const wahl = await importDialog(gewaehlt.size, info, ordnerWaehlen, ctx.letzterOrdner?.() || '');
    if (!wahl) return;
    for (const name of wahl.neue_tags) {
      try { wahl.tag_ids.push((await postJson('/api/tags/anlegen', { name })).id); }
      catch (e) { alert(`Tag „${name}“: ${e.message}`); return; }
    }
    const ids = [...gewaehlt]; let ok = 0, da = 0; const fehler = [], ordner = new Set(), sicher = [];
    const loeschenDanach = nachImportLoeschen && iphoneKaestchen;   // nur, wenn das Kästchen sichtbar und angehakt ist
    importKnopf.disabled = wegKnopf.disabled = archivKnopf.disabled = aufhebenKnopf.disabled = true;
    // Fortschritt: Balken mit Prozent, dazu eine laufende Sekundenanzeige – so sieht man, dass es nicht hängt
    // (große Videos brauchen pro Datei länger; in kleinen Stapeln, damit der Balken oft weiterrückt)
    const balken = el('progress', { class: 'iphone-balken import-balken', max: ids.length, value: 0 });
    leiste.insertBefore(balken, text.nextSibling);
    const t0 = Date.now(); let stapelStart = t0, fertig = 0;
    const anzeigen = () => {
      const p = Math.floor(fertig * 100 / ids.length), s = Math.round((Date.now() - stapelStart) / 1000);
      const rest = fertig ? Math.round((Date.now() - t0) / fertig * (ids.length - fertig) / 60000) : null;
      text.textContent = `Wird importiert … ${p} % (${zahl(fertig)} / ${zahl(ids.length)})` +
        (s >= 5 ? ` · arbeitet seit ${s} s an den nächsten Dateien` : '') + (rest ? ` · noch etwa ${rest} min` : '');
      balken.value = fertig;
    };
    const ticker = setInterval(anzeigen, 1000);
    importLaeuft = true;
    window.addEventListener('beforeunload', warnen);
    for (let i = 0; i < ids.length; i += 5) {
      stapelStart = Date.now(); anzeigen();
      try {
        const e = await postJson('/api/eingang/importieren', { ...wahl, ids: ids.slice(i, i + 5) });
        ok += e.ok; da += e.schon; fehler.push(...e.fehler); e.ordner.forEach((o) => ordner.add(o)); sicher.push(...e.hashes);
      } catch (e) { fehler.push(e.message); break; }
      fertig = Math.min(ids.length, i + 5);
    }
    clearInterval(ticker); fertig = ids.length; anzeigen();
    importLaeuft = false; window.removeEventListener('beforeunload', warnen);
    // Häkchen gesetzt: was jetzt sicher im Album liegt, auf dem iPhone löschen (der Server prüft das noch einmal)
    if (loeschenDanach && sicher.length) await iphoneLoeschenStarten(sicher);
    const ziel = ordner.size === 1 ? [...ordner][0] : (wahl.art === 'import' ? info.import_ordner : null);
    meldung(`${dateien(ok)} importiert` + (da ? `, ${zahl(da)} lagen schon im Album` : '') + '.',
      ziel != null ? { text: 'Zum Ordner', aktion: () => { location.hash = ordnerHref(ziel); } } : null);
    if (fehler.length) alert(`${fehler.length} Datei(en) konnten nicht importiert werden:\n\n` + fehler.slice(0, 10).join('\n'));
    document.dispatchEvent(new CustomEvent('bildband:geaendert'));
  });
  wegKnopf.addEventListener('click', async () => {
    const n = gewaehlt.size;
    if (!confirm(`${dateien(n)} aus dem Eingang verwerfen?\n\nNur die Kopie im Eingang wird gelöscht. Das Album und die Fotos auf dem Smartphone bleiben unverändert` +
      (zustand.lokal ? ', und Bildband holt sie beim nächsten Abruf vom Smartphone nicht noch einmal.' : '.'))) return;
    try { const e = await postJson('/api/eingang/verwerfen', { ids: [...gewaehlt] }); meldung(`${dateien(e.anzahl)} verworfen.`); }
    catch (e) { alert(e.message); }
    zeigeImport(inhalt, ctx);
  });

  // Ausgewählte (z. B. überzählige Serienbilder) nicht ins Album, sondern ins Archiv legen – nur auf Klick, mit Rückfrage
  archivKnopf.addEventListener('click', async () => {
    const ids = [...gewaehlt];
    const videos = liste.filter((d) => gewaehlt.has(d.id) && d.t === 'video').length;
    if (!confirm(`${dateien(ids.length)} ins Archiv legen statt ins Album?\n\n` +
      'Sie kommen nach „_Archiv\\Duplikate\\Serien\\Jahr\\Jahr-Monat“ im Album-Ordner und werden aus dem Eingang genommen. ' +
      'Im Album, in der Zeitleiste und in der Sicherung erscheinen sie nicht. Im Explorer kannst du sie jederzeit wieder hervorholen.' +
      (videos ? `\n\nDarunter ${videos === 1 ? 'ist 1 Video' : `sind ${zahl(videos)} Videos`}.` : ''))) return;
    let ok = 0; const fehler = [];
    archivKnopf.disabled = importKnopf.disabled = wegKnopf.disabled = true;
    for (let i = 0; i < ids.length; i += 25) {
      text.textContent = `Ins Archiv … ${zahl(i)} / ${zahl(ids.length)}`;
      try { const e = await postJson('/api/eingang/archivieren', { ids: ids.slice(i, i + 25) }); ok += e.ok; fehler.push(...e.fehler); }
      catch (e) { fehler.push(e.message); break; }
    }
    meldung(`${dateien(ok)} ins Archiv gelegt (_Archiv\\Duplikate\\Serien).`);
    if (fehler.length) alert(`${fehler.length} Datei(en) konnten nicht ins Archiv gelegt werden:\n\n` + fehler.slice(0, 10).join('\n'));
    zeigeImport(inhalt, ctx);
  });

  // Ähnliche Serien suchen (Vorschlag); „Doppler auswählen“ wählt je Serie alle außer dem schärfsten aus
  const serienKnopf = el('button', { class: 'knopf klein', type: 'button', text: serien ? '🔁 Ähnliche Bilder neu suchen' : '🔁 Ähnliche Bilder finden',
    title: 'Optisch fast gleiche Bilder, die kurz nacheinander aufgenommen wurden', onclick: async () => {
      serienKnopf.disabled = true; serienKnopf.textContent = 'Wird gesucht …';
      try { serien = (await holeJson('/api/eingang/serien')).serien; }
      catch (e) { alert(e.message); serienKnopf.disabled = false; return; }
      if (!serien.length) { serien = null; meldung('Keine ähnlichen Serien gefunden.'); }
      zeigeImport(inhalt, ctx);
    } });
  let serienKasten = null;
  if (serien?.length) {
    const anzahlBilder = serien.reduce((n, s) => n + s.ids.length, 0);
    serienKasten = el('div', { class: 'serien-kasten' },
      el('p', { text: `${zahl(serien.length)} ${serien.length === 1 ? 'Serie' : 'Serien'} mit ${zahl(anzahlBilder)} ähnlichen Bildern gefunden. ` +
        'Je Serie ist das schärfste Bild mit ★ markiert. „Doppler auswählen“ wählt die übrigen aus. Tippe an, was du doch behalten willst. ' +
        'Dann „🗄 Ins Archiv …“ oder „Verwerfen“, den Rest wie gewohnt importieren.' }),
      el('div', { class: 'titel-knoepfe' },
        el('button', { class: 'knopf klein', type: 'button', text: 'Doppler auswählen', onclick: () => {
          const doppler = new Set(serien.flatMap((s) => s.ids.filter((id) => id !== s.beste)));
          alle((d) => doppler.has(d.id));
        } }),
        el('button', { class: 'knopf klein', type: 'button', text: 'Serien ausblenden', onclick: () => { serien = null; zeigeImport(inhalt, ctx); } })));
  }

  zaehlen();
  inhalt.replaceChildren(...[kopf, hinzu,
    el('h2', { class: 'abschnitt', text: 'Im Eingang – antippen wählt aus' }),
    schon ? el('div', { class: 'schon-kasten' },
      el('p', { text: `${zahl(schon)} ${schon === 1 ? 'Datei liegt' : 'Dateien liegen'} schon im Album (gleicher Inhalt). Beim Import werden sie übersprungen.` }),
      el('button', { class: 'knopf klein', type: 'button', text: `⤼ Schon im Album überspringen (${zahl(schon)})`,
        title: 'Diese Dateien aus dem Eingang nehmen. Im Album liegen sie ja schon.', onclick: async (e) => {
          if (importLaeuft) { alert('Es läuft gerade ein Import. Bitte warten, bis er fertig ist.'); return; }
          const ids = liste.filter((d) => d.a).map((d) => d.id);
          if (!confirm(`${dateien(ids.length)} aus dem Eingang nehmen, weil sie schon im Album liegen?\n\n` +
            'Gelöscht wird nur die Kopie im Eingang. Das Album bleibt unverändert.')) return;
          e.target.disabled = true;
          let n = 0;
          try {
            for (let i = 0; i < ids.length; i += 200) {
              e.target.textContent = `Wird übersprungen … ${zahl(i)} / ${zahl(ids.length)}`;
              n += (await postJson('/api/eingang/verwerfen', { ids: ids.slice(i, i + 200) })).anzahl;
            }
            meldung(`${dateien(n)} übersprungen – sie lagen schon im Album.`);
          } catch (err) { alert(err.message); }
          for (const id of ids) gewaehlt.delete(id);
          zeigeImport(inhalt, ctx);
        } })) : null,
    el('div', { class: 'titel-knoepfe import-wahl' },
      el('button', { class: 'knopf klein', type: 'button', text: 'Alle neuen auswählen', onclick: () => alle((d) => !d.a) }),
      el('button', { class: 'knopf klein', type: 'button', text: 'Alle', onclick: () => alle(() => true) }),
      el('button', { class: 'knopf klein', type: 'button', text: 'Auswahl aufheben', onclick: () => alle(() => false) }),
      serienKnopf, iphoneKaestchen, groessenSchalter()),
    serienKasten, raster, leiste].filter(Boolean));   // replaceChildren würde null als Text „null“ einfügen
  document.body.classList.add('import-offen');
}
