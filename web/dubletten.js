// Dubletten-Vergleich: alle Kopien eines Bildes mit Speicherort nebeneinander, jede einzeln löschbar.
import { zustand, loeschen } from './aktionen.js';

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

const ordnerHref = (o) => '#/ordner/' + (o || '').split('\\').map(encodeURIComponent).join('/');

/** Öffnet den Vergleich für die Datei mit dieser ID. `nachher` wird nach dem Schließen aufgerufen, wenn etwas gelöscht wurde. */
export async function dublettenVergleich(id, { nachher = () => {} } = {}) {
  let geaendert = false;
  const inhalt = el('div', { class: 'dv-inhalt' }, el('p', { text: 'Wird geladen …' }));
  const dlg = el('dialog', { class: 'dialog dv' },
    el('h2', { text: 'Dublette – wo liegen die Kopien?' }), inhalt,
    el('div', { class: 'dialog-knoepfe' }, el('button', { class: 'knopf', type: 'button', text: 'Schließen', onclick: () => dlg.close() })));
  dlg.addEventListener('close', () => { dlg.remove(); if (geaendert) nachher(); });
  document.body.append(dlg); dlg.showModal();

  const r = await (await fetch(`/api/datei/${id}`)).json();
  // alle Kopien im Album (die aktuelle zuerst) und im Archiv
  let album = [{ id: r.id, ordner: r.ordner, name: r.name, hier: true }, ...(r.dubletten || []).filter((o) => !o.archiv)];
  let archiv = (r.dubletten || []).filter((o) => o.archiv);

  const pfadText = (o) => (o.ordner ? o.ordner + '\\' : '') + o.name;
  const liste = (orte) => orte.slice(0, 12).map((o) => '• ' + pfadText(o)).join('\n') + (orte.length > 12 ? `\n… und ${orte.length - 12} weitere` : '');
  const zeichnen = () => {
    const n = album.length + archiv.length;
    if (!n) { dlg.close(); return; }
    const loeschbar = zustand.loeschenErlaubt;
    inhalt.replaceChildren(
      el('p', { class: 'dv-text', text: (n > 1 ? `Dieser Inhalt liegt ${n}× vor – die Dateien sind Byte für Byte gleich. ` : 'Nur noch eine Kopie übrig. ') +
        (loeschbar ? 'Lösche einzelne Kopien – oder alle auf einmal. Gelöschtes kommt in den Papierkorb und lässt sich wiederherstellen.' : '') }),
      loeschbar && n > 1 ? el('div', { class: 'dv-alle' },
        el('button', { class: 'knopf klein gefahr', type: 'button', text: `Alle ${n} Kopien löschen` + (archiv.length ? ' (auch im Archiv)' : ''), onclick: async () => {
          if (await loeschen(album.map((o) => o.id), `Alle ${n} Kopien\n\n` + liste([...album, ...archiv]) + '\n\n', { archiv: archiv.map((o) => o.wid) })) {
            geaendert = true; album = []; archiv = []; dlg.close();
          }
        } })) : null,
      ...album.map((o) => el('div', { class: 'dv-karte' + (o.hier ? ' hier' : '') },
        el('img', { src: `/vorschau/${o.id}`, alt: '', loading: 'lazy' }),
        el('div', { class: 'dv-ort' },
          el('div', { class: 'dv-ordner', text: o.ordner || 'Album (oberste Ebene)' }),
          el('div', { class: 'dv-name', text: o.name }),
          o.hier ? el('span', { class: 'dv-marke', text: 'dieses hier' }) : null),
        el('div', { class: 'dv-knoepfe' },
          el('a', { class: 'knopf klein', href: ordnerHref(o.ordner), text: 'Ordner öffnen', onclick: () => dlg.close() }),
          loeschbar ? el('button', { class: 'knopf klein gefahr', type: 'button', text: 'Löschen', onclick: async () => {
            const letzte = album.length === 1 ? '\n\nHinweis: Das ist die letzte Kopie im Album' + (archiv.length ? ' (im Archiv bleiben Kopien).' : '.') + '\n' : '';
            if (await loeschen([o.id], `„${pfadText(o)}“${letzte}`)) {
              geaendert = true; album = album.filter((x) => x.id !== o.id);
              zeichnen();
            }
          } }) : null))),
      ...archiv.map((o) => el('div', { class: 'dv-karte archiv' },
        el('span', { class: 'dv-symbol', text: '🗄' }),
        el('div', { class: 'dv-ort' },
          el('div', { class: 'dv-ordner', text: o.ordner }),
          el('div', { class: 'dv-name', text: o.name }),
          el('span', { class: 'dv-marke grau', text: 'im Archiv – wird im Album nicht angezeigt' })),
        loeschbar ? el('div', { class: 'dv-knoepfe' },
          el('button', { class: 'knopf klein gefahr', type: 'button', text: 'Löschen', onclick: async () => {
            if (await loeschen([], `Die Archiv-Kopie „${pfadText(o)}“`, { archiv: [o.wid] })) {
              geaendert = true; archiv = archiv.filter((x) => x.wid !== o.wid); zeichnen();
            }
          } })) : null)));
  };
  zeichnen();
}
