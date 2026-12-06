// Sicherung: Album auf eine andere Platte sichern (z. B. USB) und im Schadensfall zurückspielen.
import { postJson, meldung, zustand } from './aktionen.js';

const zahl = (n) => (n || 0).toLocaleString('de-DE');
const gb = (b) => {
  b = b || 0;
  if (b >= 1e12) return (b / 1e12).toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' TB';
  if (b >= 1e9) return (b / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' GB';
  return Math.max(b > 0 ? 1 : 0, Math.round(b / 1e6)).toLocaleString('de-DE') + ' MB';
};
const datum = (s) => {
  if (!s) return '';
  const [d, z] = s.split(' '); const [j, m, t] = d.split('-');
  return `${+t}.${+m}.${j}` + (z ? `, ${z.slice(0, 5)} Uhr` : '');
};
const vorTagen = (s) => {
  if (!s) return '';
  const tage = Math.floor((Date.now() - new Date(s.replace(' ', 'T')).getTime()) / 864e5);
  return tage <= 0 ? 'heute' : tage === 1 ? 'gestern' : `vor ${tage} Tagen`;
};
const dauer = (s) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h} Std. ${m} Min.` : m ? `${m} Min.` : `${s} Sek.`;
};
const ART = { usb: 'USB', intern: 'intern', netz: 'Netzlaufwerk', test: 'Test' };

async function holeJson(url) {
  const r = await fetch(url, { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.fehler || r.statusText);
  return j;
}

let uhr = null;   // Fortschritts-Abfrage

export async function zeigeSicherung(inhalt, { el, setzePfad, setzeReiter }) {
  setzeReiter('ordner');
  setzePfad([{ name: 'Album', href: '#/ordner/' }, { name: 'Sicherung' }]);
  clearInterval(uhr);
  if (!zustand.lokal) {
    inhalt.replaceChildren(el('div', { class: 'titelzeile' }, el('h1', { text: 'Sicherung' })),
      el('p', { class: 'hinweis', text: 'Die Sicherung lässt sich nur am PC bedienen, auf dem Bildband läuft – dort ist auch die Platte angesteckt.' }));
    return;
  }
  inhalt.replaceChildren(el('div', { class: 'titelzeile' }, el('h1', { text: 'Sicherung' })), el('p', { class: 'hinweis', text: 'Laufwerke werden gesucht …' }));
  let d;
  try { d = await holeJson('/api/sicherung'); }
  catch (e) { inhalt.replaceChildren(el('p', { class: 'hinweis', text: 'Fehler: ' + e.message })); return; }
  if (!location.hash.startsWith('#/sicherung')) return;

  const neuLaden = () => zeigeSicherung(inhalt, { el, setzePfad, setzeReiter });
  const knopfNeu = el('button', { type: 'button', class: 'knopf klein', text: '↻ Laufwerke neu suchen', title: 'Platte eben angesteckt? Dann hier neu suchen.', onclick: neuLaden });

  // ---------- Kopf: was wird gesichert, letzter Stand ----------
  const z = d.zuletzt;
  const kopf = [
    el('div', { class: 'titelzeile' }, el('h1', { text: 'Sicherung' }), el('span', { class: 'titel-knoepfe' }, knopfNeu)),
    d.album.fehlt ? el('div', { class: 'sich-box warnung' },
      el('strong', { text: 'Das Album wurde nicht gefunden: ' + d.album.pfad }),
      el('p', { text: 'Ist die Platte angesteckt? Wenn sie defekt ist: Platte mit der Sicherung anstecken und unten „Sicherung zurückspielen“ wählen – auf eine neue Platte oder in einen neuen Ordner.' })) : null,
    el('p', { class: 'hinweis', text: `Gesichert werden alle Bilder und Videos des Albums (${zahl(d.album.anzahl)} Dateien, ${gb(d.album.bytes)}) mit Ordnerstruktur, dazu Tags und Favoriten. `
      + 'Das Archiv (Duplikate, Papierkorb) wird nicht mitgesichert. Jede Datei wird beim Kopieren anhand ihres Fingerabdrucks geprüft.' }),
    el('div', { class: 'sich-box' + (z ? '' : ' warnung') }, z
      ? el('span', { text: `Letzte Sicherung: ${datum(z.datum)} (${vorTagen(z.datum)}) auf ${z.name ? `„${z.name}“ ` : ''}(${z.laufwerk}) – ${zahl(z.anzahl)} Dateien, ${gb(z.bytes)}`
          + (z.fehler ? ` – ${zahl(z.fehler)} Datei(en) fehlten.` : '.') })
      : el('span', { text: 'Es gibt noch keine Sicherung.' })),
  ];

  // ---------- Fortschritt (für Sichern und Zurückspielen) ----------
  const fortschritt = el('div', { class: 'sich-box sich-fortschritt', hidden: true });
  const zeigeStand = (s) => {
    if (!s.laeuft && !s.ergebnis) { fortschritt.hidden = true; return; }
    fortschritt.hidden = false;
    const anteil = s.bytes_gesamt ? s.bytes_fertig / s.bytes_gesamt : (s.dateien_gesamt ? s.dateien_fertig / s.dateien_gesamt : 0);
    const sek = ((s.ende || Date.now() / 1000) - s.start);
    const rate = sek > 3 ? s.bytes_fertig / sek : 0;
    const rest = rate > 0 && s.laeuft ? (s.bytes_gesamt - s.bytes_fertig) / rate : null;
    const kinder = [el('strong', { text: s.laeuft ? (s.art === 'zurueck' ? 'Zurückspielen läuft …' : 'Sicherung läuft …') : (s.ok ? '✓ ' : '⚠ ') + s.ergebnis })];
    if (s.laeuft) {
      kinder.push(el('div', { class: 'balken' }, el('div', { class: 'balken-fuell', style: `width:${(anteil * 100).toFixed(1)}%` })));
      kinder.push(el('p', { class: 'klein', text: `${s.schritt}: ${zahl(s.dateien_fertig)} von ${zahl(s.dateien_gesamt)} Dateien, ${gb(s.bytes_fertig)} von ${gb(s.bytes_gesamt)}`
        + (rate ? ` · ${gb(rate)}/s` : '') + (rest != null ? ` · noch etwa ${dauer(rest)}` : '') }));
      if (s.aktuell) kinder.push(el('p', { class: 'klein gedimmt', text: s.aktuell }));
      kinder.push(el('p', { class: 'klein gedimmt', text: 'Bildband kann währenddessen normal benutzt werden. Die Platte bitte erst abziehen, wenn die Sicherung fertig ist.' }));
      kinder.push(el('button', { type: 'button', class: 'knopf klein gefahr', text: s.abbrechen_angefordert ? 'Wird abgebrochen …' : 'Abbrechen', disabled: s.abbrechen_angefordert,
        onclick: async () => { if (confirm('Wirklich abbrechen? Was schon kopiert ist, bleibt erhalten.')) await postJson('/api/sicherung/abbrechen', {}); } }));
    } else {
      kinder.push(el('p', { class: 'klein', text: `Dauer: ${dauer(sek)}` }));
      if (s.fehler_anzahl) kinder.push(el('details', {}, el('summary', { text: `${zahl(s.fehler_anzahl)} Problem(e) anzeigen` }),
        el('ul', { class: 'klein' }, ...s.fehler.map((f) => el('li', { text: f })))));
      if (s.warnungen.length) kinder.push(el('details', {}, el('summary', { text: `${zahl(s.warnungen.length)} Hinweis(e)` }),
        el('ul', { class: 'klein' }, ...s.warnungen.map((f) => el('li', { text: f })))));
    }
    fortschritt.replaceChildren(...kinder);
  };
  const verfolgen = () => {
    clearInterval(uhr);
    uhr = setInterval(async () => {
      if (!fortschritt.isConnected) { clearInterval(uhr); return; }
      let s; try { s = await holeJson('/api/sicherung/stand'); } catch { return; }
      zeigeStand(s);
      if (!s.laeuft) { clearInterval(uhr); if (s.ergebnis) setTimeout(neuLaden, 4000); }
    }, 1000);
  };
  zeigeStand(d.stand);
  if (d.stand.laeuft) verfolgen();

  // ---------- Sichern ----------
  // Läuft gerade etwas (Seite war zu oder neu geladen)? Dann die damals gewählten Optionen wieder anzeigen.
  const st = d.stand;
  const gleicheWurzel = (l) => st.wurzel && l.wurzel.toLowerCase() === st.wurzel.toLowerCase();
  const laufendSichern = st.laeuft && st.art === 'sichern';
  let wurzel = null, modus = laufendSichern && st.modus ? st.modus : 'aktualisieren';
  const geeignet = d.laufwerke.filter((l) => !l.gesperrt);
  const vorgabe = (laufendSichern && d.laufwerke.find(gleicheWurzel)) || (z && geeignet.find((l) => l.lw === z.laufwerk)) || geeignet.find((l) => l.sicherung) || geeignet.find((l) => l.art === 'usb') || null;
  const planBox = el('div', { class: 'sich-plan' });
  const startKnopf = el('button', { type: 'button', class: 'knopf haupt', text: '💾 Sicherung starten', disabled: true });
  const startText = el('span', { class: 'sich-aktion-text' });
  const zielHinweis = el('p', { class: 'sich-box klein' });
  const LAEUFT_TEXT = 'Gerade läuft eine Sicherung oder ein Zurückspielen – bitte warten, bis es fertig ist (Fortschritt oben).';

  const laufwerkKarte = (l, name, gewaehlt, beiWahl, mitSicherungInfo = true) => {
    const s = l.sicherung;
    const titel = `${l.lw}${l.name ? ' „' + l.name + '“' : ''}`;
    const zeile2 = [ART[l.art] || l.art, l.geraet, `${gb(l.frei)} frei von ${gb(l.gesamt)}`, l.dateisystem].filter(Boolean).join(' · ');
    const radio = el('input', { type: 'radio', name, value: l.wurzel, checked: gewaehlt, disabled: !!l.gesperrt && name === 'sich-ziel' });
    radio.addEventListener('change', () => beiWahl(l));
    return el('label', { class: 'sich-lw' + (l.gesperrt && name === 'sich-ziel' ? ' gesperrt' : '') },
      radio,
      el('span', { class: 'sich-lw-text' },
        el('strong', { text: titel + (l.art === 'usb' ? '  🔌' : '') }),
        el('span', { class: 'klein', text: zeile2 }),
        l.gesperrt && name === 'sich-ziel' ? el('span', { class: 'klein warn-text', text: l.gesperrt }) : null,
        mitSicherungInfo && s ? el('span', { class: 'klein ok-text', text: s.zuletzt ? `Enthält eine Sicherung vom ${datum(s.zuletzt)}: ${zahl(s.anzahl)} Dateien, ${gb(s.bytes)}${s.vollstaendig ? '' : ' (unvollständig)'}` : 'Enthält eine angefangene Sicherung.' }) : null,
        l.system && name === 'sich-ziel' ? el('span', { class: 'klein gedimmt', text: 'Windows-Laufwerk im PC – schützt nicht, wenn der PC ausfällt. Besser eine externe Platte.' }) : null));
  };

  let planNr = 0;
  const planHolen = async () => {
    startKnopf.disabled = true;
    startText.textContent = wurzel ? 'Wird berechnet …' : 'Erst oben unter „Wohin?“ eine Platte wählen.';
    if (!wurzel) { planBox.replaceChildren(el('p', { class: 'hinweis klein', text: geeignet.length ? 'Bitte oben ein Ziel wählen.' : 'Keine geeignete Platte gefunden. Externe Platte anstecken und „↻ Laufwerke neu suchen“ antippen.' })); zielHinweis.hidden = true; return; }
    const ziel = wurzel.replace(/\\$/, '') + '\\Bildband-Sicherung';
    zielHinweis.hidden = false;
    zielHinweis.replaceChildren(el('strong', { text: 'Muss die Platte leer sein? Nein. ' }),
      `Bildband schreibt nur in den Ordner „${ziel}“ und legt ihn bei Bedarf an. Alles andere auf der Platte bleibt, wie es ist.`);
    const nr = ++planNr;
    planBox.replaceChildren(el('p', { class: 'hinweis klein', text: 'Wird berechnet …' }));
    let p;
    try { p = await holeJson(`/api/sicherung/plan?wurzel=${encodeURIComponent(wurzel)}&modus=${modus}`); }
    catch (e) { if (nr === planNr) { planBox.replaceChildren(el('p', { class: 'warn-text', text: e.message })); startText.textContent = 'Geht so nicht – siehe Meldung oben.'; } return; }
    if (nr !== planNr) return;
    const zeilen = [];
    if (modus === 'neu') {
      zeilen.push(`Alles neu kopieren: ${zahl(p.kopieren)} Dateien, ${gb(p.kopieren_bytes)}.`);
      if (p.vorhanden) zeilen.push(`Die vorhandene Sicherung in diesem Ordner (${gb(p.bestehend_bytes)}) wird vorher gelöscht.`);
    } else {
      if (!p.vorhanden) zeilen.push(`Erste Sicherung auf dieser Platte: ${zahl(p.kopieren)} Dateien, ${gb(p.kopieren_bytes)}.`);
      else {
        zeilen.push(p.kopieren ? `Neu oder geändert, wird kopiert: ${zahl(p.kopieren)} Dateien, ${gb(p.kopieren_bytes)}.` : 'Keine neuen oder geänderten Dateien.');
        if (p.verschieben) zeilen.push(`Im Album verschoben oder umbenannt, wird in der Sicherung nachgezogen (ohne neu zu kopieren): ${zahl(p.verschieben)}.`);
        if (p.entfernen) zeilen.push(modus === 'aktualisieren'
          ? `Nicht mehr im Album, kommt in der Sicherung nach „_Entfernt“: ${zahl(p.entfernen)} Dateien (${gb(p.entfernen_bytes)}).`
          : `Nicht mehr im Album, wird aus der Sicherung gelöscht: ${zahl(p.entfernen)} Dateien (${gb(p.entfernen_bytes)}).`);
        zeilen.push(`Schon aktuell gesichert: ${zahl(p.unveraendert)} Dateien.`);
        if (p.entfernt_bytes) zeilen.push(`Im Ordner „_Entfernt“ liegen ${gb(p.entfernt_bytes)} aus früheren Sicherungen. „Genau abgleichen“ oder „Komplett neu“ räumen ihn nicht auf – er lässt sich bei Bedarf im Explorer löschen.`);
      }
    }
    if (p.andere_quelle) zeilen.push(`Achtung: Die vorhandene Sicherung stammt von einem anderen Album („${p.quelle_alt}“).`);
    const platz = el('p', { class: p.reicht ? 'ok-text' : 'warn-text', text: p.reicht
      ? `✓ Platz reicht: benötigt ${gb(p.benoetigt)} (inkl. 1 GB Reserve), verfügbar ${gb(p.verfuegbar)}.`
      : `✗ Nicht genug Platz: benötigt ${gb(p.benoetigt)} (inkl. 1 GB Reserve), verfügbar nur ${gb(p.verfuegbar)}. Bitte eine größere Platte wählen oder dort Platz schaffen.` });
    planBox.replaceChildren(el('ul', { class: 'sich-liste' }, ...zeilen.map((t) => el('li', { text: t }))), platz,
      el('p', { class: 'klein gedimmt', text: `Ziel: ${p.ziel_album}` }));
    const nichtsZuTun = modus !== 'neu' && p.vorhanden && !p.kopieren && !p.verschieben && !p.entfernen;
    const allesAktuell = nichtsZuTun && p.daten_aktuell;   // Dateien, Tags und Favoriten schon gesichert
    startKnopf.disabled = !p.reicht || d.stand.laeuft || allesAktuell;
    const lwName = p.laufwerk ? `${p.laufwerk.lw}${p.laufwerk.name ? ' „' + p.laufwerk.name + '“' : ''}` : wurzel;
    const lwKurz = p.laufwerk ? p.laufwerk.lw : wurzel;
    startKnopf.textContent = allesAktuell ? `✓ Sicherung auf ${lwKurz} ist aktuell` : nichtsZuTun ? `💾 Tags und Favoriten auf ${lwKurz} sichern` : modus === 'neu' ? `💾 Komplett neu auf ${lwKurz} sichern` : `💾 Sicherung auf ${lwKurz} starten`;
    const modusName = { aktualisieren: 'Aktualisieren', abgleichen: 'Genau abgleichen', neu: 'Komplett neu sichern' }[modus];
    startText.textContent = d.stand.laeuft ? LAEUFT_TEXT
      : !p.reicht ? 'Nicht genug Platz auf dieser Platte – siehe oben.'
      : allesAktuell ? `Nichts zu tun: Alle Dateien, Tags und Favoriten sind auf ${lwName} auf dem neuesten Stand.`
      : nichtsZuTun && p.daten_stand_bekannt ? 'Alle Dateien sind schon gesichert. Seit der letzten Sicherung wurden aber Tags oder Favoriten geändert – ein Klick sichert sie.'
      : nichtsZuTun ? 'Alle Dateien sind schon gesichert. Ob auch Tags und Favoriten aktuell sind, kann Bildband bei dieser Sicherung noch nicht erkennen. Nach einem Klick hier merkt es sich den Stand und zeigt künftig „ist aktuell“ an.'
      : `Hier klicken, um mit „${modusName}“ auf ${lwName} zu sichern.`;
    startKnopf.onclick = async () => {
      if (modus === 'neu' && p.vorhanden && !confirm(`Die vorhandene Sicherung in „${p.ziel}“ wird gelöscht und alles neu kopiert (${gb(p.kopieren_bytes)}).\n\nBis das fertig ist, gibt es auf dieser Platte keine gültige Sicherung. Fortfahren?`)) return;
      if (modus === 'abgleichen' && p.entfernen && !confirm(`${zahl(p.entfernen)} Dateien, die nicht mehr im Album sind, werden aus der Sicherung gelöscht.\n\nFortfahren?`)) return;
      startKnopf.disabled = true;
      try { await postJson('/api/sicherung/starten', { wurzel, modus }); }
      catch (e) { alert(e.message); startKnopf.disabled = false; return; }
      d.stand.laeuft = true;
      startText.textContent = LAEUFT_TEXT;
      zeigeStand({ laeuft: true, schritt: 'Vorbereiten', dateien_fertig: 0, dateien_gesamt: p.kopieren, bytes_fertig: 0, bytes_gesamt: p.kopieren_bytes, start: Date.now() / 1000, fehler: [], warnungen: [] });
      verfolgen();
      fortschritt.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  };

  const zielListe = el('div', { class: 'sich-lw-liste', role: 'radiogroup', 'aria-label': 'Ziel der Sicherung' },
    ...d.laufwerke.map((l) => laufwerkKarte(l, 'sich-ziel', l === vorgabe, (x) => { wurzel = x.wurzel; planHolen(); })));
  if (vorgabe) wurzel = vorgabe.wurzel;

  const MODI = [
    ['aktualisieren', 'Aktualisieren (empfohlen, schnell)',
      'Nur Neues und Geändertes wird kopiert; im Album verschobene Dateien werden in der Sicherung nur nachgezogen. Was im Album nicht mehr da ist, wandert in der Sicherung in den Ordner „_Entfernt“ – zur Sicherheit, falls es aus Versehen gelöscht wurde.'],
    ['abgleichen', 'Genau abgleichen (schnell)',
      'Wie „Aktualisieren“, aber was im Album nicht mehr da ist, wird auch aus der Sicherung gelöscht. Danach entspricht die Sicherung genau dem jetzigen Album – ohne alles neu zu kopieren.'],
    ['neu', 'Komplett neu sichern (dauert lange)',
      'Die alte Sicherung auf dieser Platte wird gelöscht und alles neu kopiert (bei rund 640 GB über USB 3 etwa 1,5 bis 2 Stunden). Sinnvoll, wenn die alte Sicherung beschädigt ist oder von Hand verändert wurde.'],
  ];
  const modusListe = el('div', { class: 'sich-modi', role: 'radiogroup', 'aria-label': 'Art der Sicherung' },
    ...MODI.map(([wert, titel, text]) => {
      const r = el('input', { type: 'radio', name: 'sich-modus', value: wert, checked: wert === modus });
      r.addEventListener('change', () => { modus = wert; planHolen(); });
      return el('label', { class: 'sich-modus' }, r, el('span', {}, el('strong', { text: titel }), el('span', { class: 'klein', text: text })));
    }));

  const sichern = el('section', { class: 'sich-abschnitt sich-teil sichern-teil' },
    el('h2', {}, '💾 1. Sichern', el('span', { class: 'unter', text: 'Album → Sicherungsplatte kopieren' })),
    el('h3', { text: 'Wohin?' }),
    zielListe,
    zielHinweis,
    el('h3', { text: 'Wie?' }),
    modusListe,
    el('h3', { text: 'Was passiert?' }),
    planBox,
    el('div', { class: 'sich-aktion' }, startKnopf, startText));

  // ---------- Zurückspielen ----------
  const mitSicherung = d.laufwerke.filter((l) => l.sicherung);
  const laufendQuelle = st.laeuft && st.art === 'zurueck' ? mitSicherung.find(gleicheWurzel) : null;
  let quelle = laufendQuelle ? laufendQuelle.wurzel : mitSicherung.length === 1 ? mitSicherung[0].wurzel : (vorgabe?.sicherung ? vorgabe.wurzel : null);
  const zielFeld = el('input', { type: 'text', class: 'sich-feld', value: laufendQuelle && st.ziel ? st.ziel : d.album.pfad, spellcheck: 'false', 'aria-label': 'Wohin zurückspielen' });
  const tagsKasten = el('input', { type: 'checkbox', checked: true });
  const alsAlbumKasten = el('input', { type: 'checkbox' });
  const alsAlbumZeile = el('label', { class: 'sich-kasten', hidden: true }, alsAlbumKasten, ' Diesen Ordner künftig als Album verwenden (z. B. neue Platte)');
  const zurueckBox = el('div', { class: 'sich-plan' });
  const zurueckKnopf = el('button', { type: 'button', class: 'knopf haupt', text: '⏪ Zurückspielen', disabled: true });
  const zurueckText = el('span', { class: 'sich-aktion-text' });
  const pruefKnopf = el('button', { type: 'button', class: 'knopf klein', text: '↻ Erneut prüfen', title: 'Prüft noch einmal, was am Ziel fehlt (z. B. nach Änderungen im Explorer).' });

  const zurueckPruefen = async () => {
    zurueckKnopf.disabled = true;
    alsAlbumZeile.hidden = zielFeld.value.trim().toLowerCase() === d.album.pfad.toLowerCase();
    if (!quelle) {
      zurueckBox.replaceChildren(el('p', { class: 'hinweis klein', text: 'Bitte die Platte mit der Sicherung wählen.' }));
      zurueckText.textContent = 'Erst oben unter „Von welcher Platte?“ die Platte mit der Sicherung wählen.'; return;
    }
    zurueckBox.replaceChildren(el('p', { class: 'hinweis klein', text: 'Wird geprüft …' }));
    zurueckText.textContent = 'Wird geprüft …';
    let p;
    try { p = await holeJson(`/api/sicherung/zurueck_plan?wurzel=${encodeURIComponent(quelle)}&ziel=${encodeURIComponent(zielFeld.value.trim())}`); }
    catch (e) { zurueckBox.replaceChildren(el('p', { class: 'warn-text', text: e.message })); zurueckText.textContent = 'Geht so nicht – siehe Meldung oben.'; return; }
    const s = p.sicherung || {};
    const zeilen = [
      `In der Sicherung (Stand ${datum(s.zuletzt) || 'unbekannt'}): ${zahl(p.gesamt)} Dateien.`,
      p.fehlt ? `Fehlen am Ziel, werden zurückkopiert: ${zahl(p.fehlt)} Dateien, ${gb(p.fehlt_bytes)}.` : 'Am Ziel fehlt nichts – alle Dateien sind da.',
      `Schon vorhanden (bleiben unverändert): ${zahl(p.vorhanden)}.`,
    ];
    if (p.abweichend) zeilen.push(`Am Ziel vorhanden, aber anders als in der Sicherung (werden nicht überschrieben): ${zahl(p.abweichend)}, z. B. ${p.abweichend_beispiele.slice(0, 3).join(', ')}.`);
    if (p.daten_da) zeilen.push(p.tags_art === 'vollstaendig'
      ? 'Bildbands Datenbank ist leer (neuer PC?): Tags, Favoriten und Index werden komplett aus der Sicherung übernommen.'
      : 'Tags und Favoriten aus der Sicherung werden ergänzt (vorhandene bleiben).');
    const platz = el('p', { class: p.reicht ? 'ok-text' : 'warn-text', text: p.reicht ? `✓ Platz am Ziel reicht (frei: ${gb(p.frei)}).` : `✗ Am Ziel ist zu wenig Platz: benötigt ${gb(p.benoetigt)}, frei ${gb(p.frei)}.` });
    zurueckBox.replaceChildren(el('ul', { class: 'sich-liste' }, ...zeilen.map((t) => el('li', { text: t }))), platz,
      el('p', { class: 'klein gedimmt', text: `Von: ${p.quelle}\\Album  →  Nach: ${p.ziel_album}` }));
    zurueckKnopf.disabled = !p.reicht || d.stand.laeuft || (!p.fehlt && !tagsKasten.checked && !alsAlbumKasten.checked);
    const qKurz = (mitSicherung.find((l) => l.wurzel === quelle) || {}).lw || quelle;
    zurueckKnopf.textContent = p.fehlt ? `⏪ ${zahl(p.fehlt)} Dateien von ${qKurz} ${alsAlbumZeile.hidden ? 'ins Album' : 'in den Ordner oben'} zurückspielen` : `⏪ Nur Tags und Favoriten von ${qKurz} übernehmen`;
    zurueckText.textContent = d.stand.laeuft ? LAEUFT_TEXT
      : !p.reicht ? 'Am Ziel ist zu wenig Platz – siehe oben.'
      : p.fehlt ? 'Hier klicken, um die fehlenden Dateien zurückzukopieren. Vorhandene Dateien bleiben unverändert.'
      : zurueckKnopf.disabled ? 'Nichts zu tun: Am Ziel fehlt nichts.'
      : 'Am Ziel fehlt nichts. Ein Klick übernimmt nur Tags und Favoriten aus der Sicherung. Im Normalfall ist das nicht nötig.';
    zurueckKnopf.onclick = async () => {
      if (!confirm(`${p.fehlt ? `${zahl(p.fehlt)} Dateien (${gb(p.fehlt_bytes)}) werden nach „${p.ziel_album}“ zurückkopiert.` : 'Es werden keine Dateien kopiert.'}`
        + `\nVorhandene Dateien werden nicht überschrieben.${tagsKasten.checked ? '\nTags und Favoriten werden aus der Sicherung übernommen.' : ''}\n\nStarten?`)) return;
      zurueckKnopf.disabled = true;
      try { await postJson('/api/sicherung/zurueckspielen', { wurzel: quelle, ziel: zielFeld.value.trim(), tags: tagsKasten.checked, als_album: alsAlbumKasten.checked && !alsAlbumZeile.hidden }); }
      catch (e) { alert(e.message); zurueckKnopf.disabled = false; return; }
      d.stand.laeuft = true;
      zurueckText.textContent = LAEUFT_TEXT;
      zeigeStand({ laeuft: true, art: 'zurueck', schritt: 'Vorbereiten', dateien_fertig: 0, dateien_gesamt: p.fehlt, bytes_fertig: 0, bytes_gesamt: p.fehlt_bytes, start: Date.now() / 1000, fehler: [], warnungen: [] });
      verfolgen();
      fortschritt.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  };
  pruefKnopf.addEventListener('click', zurueckPruefen);
  zielFeld.addEventListener('change', zurueckPruefen);
  tagsKasten.addEventListener('change', zurueckPruefen);

  const zurueck = el('section', { class: 'sich-abschnitt sich-teil zurueck-teil' },
    el('h2', {}, '⏪ 2. Zurückspielen', el('span', { class: 'unter', text: 'nur im Schadensfall: Sicherungsplatte → Album kopieren' })),
    el('p', { class: 'hinweis klein', text: 'Ist die Album-Platte defekt oder sind Dateien verloren gegangen: Platte mit der Sicherung anstecken, hier wählen und zurückspielen. '
      + 'Kopiert werden nur Dateien, die am Ziel fehlen – vorhandene werden nie überschrieben, und am Ziel wird nichts gelöscht. Jede Datei wird gegen ihren Fingerabdruck geprüft. Danach sind auch Tags und Favoriten wieder da.' }),
    el('p', { class: 'hinweis klein', text: 'Neue Platte? Sie kann denselben Laufwerksbuchstaben bekommen (Datenträgerverwaltung) – dann einfach den bisherigen Album-Ordner als Ziel lassen. Sonst den neuen Ort eintragen und „künftig als Album verwenden“ anhaken.' }),
    el('h3', { text: 'Von welcher Platte?' }),
    mitSicherung.length
      ? el('div', { class: 'sich-lw-liste', role: 'radiogroup', 'aria-label': 'Sicherung wählen' },
          ...mitSicherung.map((l) => laufwerkKarte(l, 'sich-quelle', l.wurzel === quelle, (x) => { quelle = x.wurzel; zurueckPruefen(); })))
      : el('p', { class: 'hinweis klein', text: 'Auf keinem Laufwerk wurde eine Bildband-Sicherung gefunden. Platte angesteckt? Dann oben „↻ Laufwerke neu suchen“.' }),
    el('h3', { text: 'Wohin?' }),
    zielFeld,
    el('label', { class: 'sich-kasten' }, tagsKasten, ' Tags und Favoriten aus der Sicherung übernehmen'),
    alsAlbumZeile,
    el('h3', { text: 'Was passiert?' }),
    zurueckBox,
    el('p', {}, pruefKnopf),
    el('div', { class: 'sich-aktion' }, zurueckKnopf, zurueckText));

  // ---------- Verlauf: was wurde wann durchgeführt ----------
  const VORGANG = { aktualisieren: 'Sicherung aktualisiert', abgleichen: 'Sicherung genau abgeglichen', neu: 'Komplett neu gesichert' };
  const AUSGANG = {
    ok: ['✓', 'erfolgreich', 'ok-text'], probleme: ['⚠', 'mit Problemen', 'warn-text'],
    abgebrochen: ['■', 'abgebrochen', 'gedimmt'], fehler: ['✗', 'fehlgeschlagen', 'warn-text'],
  };
  const verlaufZeile = (v) => {
    const [zeichen, wort, farbe] = AUSGANG[v.ausgang] || AUSGANG.fehler;
    const was = v.art === 'zurueck' ? 'Sicherung zurückgespielt' : (VORGANG[v.modus] || 'Sicherung');
    const titel = `${was} – ${v.ausgang === 'probleme' ? `${zahl(v.fehler)} Datei(en) mit Problemen` : wort}`;
    const zahlen = [`${zahl(v.dateien)} Dateien ${v.art === 'zurueck' ? 'zurückkopiert' : 'kopiert'} (${gb(v.bytes)})`];
    if (v.verschoben) zahlen.push(`${zahl(v.verschoben)} verschoben`);
    if (v.entfernt) zahlen.push(`${zahl(v.entfernt)} ${v.modus === 'aktualisieren' ? 'nach „_Entfernt“' : 'gelöscht'}`);
    const weg = el('button', { type: 'button', class: 'verlauf-weg', text: '🗑', title: 'Diesen Eintrag löschen', 'aria-label': `Eintrag „${titel}“ vom ${datum(v.start)} löschen`,
      onclick: async () => {
        if (!confirm(`Diesen Eintrag aus dem Verlauf löschen?\n\n${titel}\n${datum(v.start)}\n\nAn Album und Sicherung ändert sich dadurch nichts.`)) return;
        weg.disabled = true;
        try { verlauf = (await postJson('/api/sicherung/verlauf_loeschen', { id: v.id })).verlauf || []; }
        catch (e) { alert(e.message); weg.disabled = false; return; }
        zeichneVerlauf();
      } });
    return el('li', { class: v.ausgang },
      el('span', { class: 'zeichen ' + farbe, text: zeichen, 'aria-hidden': 'true' }),
      el('span', { class: 'text' },
        el('strong', { text: titel }),
        el('span', { class: 'klein', text: `${datum(v.start)} · Dauer ${dauer(v.dauer)} · ${v.art === 'zurueck' ? 'von' : 'auf'} ${v.laufwerk || '?'}` }),
        el('span', { class: 'klein', text: zahlen.join(' · ') }),
        v.meldung ? el('span', { class: 'klein gedimmt', text: v.meldung }) : null,
        v.beispiele?.length ? el('details', { class: 'klein' }, el('summary', { text: 'Betroffene Dateien' }),
          el('ul', { class: 'klein' }, ...v.beispiele.map((f) => el('li', { text: f })),
            v.fehler > v.beispiele.length ? el('li', { text: `… und ${zahl(v.fehler - v.beispiele.length)} weitere` }) : null)) : null),
      weg);
  };
  let verlauf = d.verlauf || [];
  let alleZeigen = false;
  const ZEIGEN = 10;
  const verlaufInhalt = el('div');
  const zeichneVerlauf = () => {
    if (!verlauf.length) {
      verlaufInhalt.replaceChildren(el('p', { class: 'hinweis klein', text: 'Noch keine Einträge. Ab jetzt wird jede Sicherung und jedes Zurückspielen hier festgehalten.' }));
      return;
    }
    const zeigen = alleZeigen ? verlauf : verlauf.slice(0, ZEIGEN);
    const liste = el('ul', { class: 'sich-verlauf', 'aria-label': 'Verlauf der Sicherungen' }, ...zeigen.map(verlaufZeile));
    const alleKnopf = verlauf.length > zeigen.length ? el('p', {}, el('button', { type: 'button', class: 'knopf klein', text: `Alle ${zahl(verlauf.length)} Einträge anzeigen`,
      onclick: () => { alleZeigen = true; zeichneVerlauf(); } })) : null;
    verlaufInhalt.replaceChildren(liste, ...(alleKnopf ? [alleKnopf] : []));
  };
  zeichneVerlauf();
  const verlaufTeil = el('section', { class: 'sich-abschnitt' },
    el('h2', { text: '3. Verlauf' }),
    el('p', { class: 'hinweis klein', text: 'Was wann gesichert, abgeglichen oder zurückgespielt wurde – das Neueste zuerst. Mit 🗑 lässt sich ein Eintrag löschen; an Album und Sicherung ändert das nichts.' }),
    verlaufInhalt);

  inhalt.replaceChildren(...kopf.filter(Boolean), fortschritt, sichern, zurueck, verlaufTeil);
  planHolen();
  zurueckPruefen();
}
