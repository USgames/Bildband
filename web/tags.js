// Tags (Schlagworte) und Favoriten: Auswahl-Dialog für eine oder viele Dateien, Favorit umschalten.
// Alles hängt am Inhalt der Datei (Hash) – verschobene Dateien behalten ihre Tags.
import { postJson, meldung } from './aktionen.js';

export async function alleTags() {
  const r = await fetch('/api/tags');
  if (!r.ok) throw new Error('Tags nicht verfügbar');
  return r.json();
}

function el(tag, attrs = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kinder) if (k != null) e.append(k);
  return e;
}

/** Ein Tag als farbiges Etikett (optional als Link). */
export function tagChip(t, { href, anzahl } = {}) {
  const c = el(href ? 'a' : 'span', { class: 'tag-chip', href, style: `--tagfarbe:${t.farbe || '#a8b4c4'}` }, t.name);
  if (anzahl != null) c.append(el('span', { class: 'tag-zahl', text: anzahl.toLocaleString('de-DE') }));
  return c;
}

const dateienText = (n) => `${n.toLocaleString('de-DE')} ${n === 1 ? 'Datei' : 'Dateien'}`;

/**
 * Dialog: Tags für die Dateien `ids` setzen. Antippen schaltet einen Tag für alle gewählten Dateien an bzw. aus;
 * „teilweise“ zeigt an, dass nur ein Teil der Dateien den Tag hat. Änderungen gelten sofort.
 * Liefert ein Promise, das beim Schließen mit true erfüllt wird, wenn sich etwas geändert hat.
 */
export async function tagDialog(ids, { titel } = {}) {
  let tags = await alleTags();
  let stand = await postJson('/api/tags/stand', { ids });
  const n = stand.anzahl || ids.length;
  let geaendert = false;
  return new Promise((fertig) => {
    const suche = el('input', { type: 'search', placeholder: 'Tag suchen oder neu anlegen …', 'aria-label': 'Tag suchen oder neu anlegen', enterkeyhint: 'done' });
    const liste = el('div', { class: 'tag-liste', role: 'group', 'aria-label': 'Tags' });
    // Favorit gleich hier mit umschalten – auch für eine ganze Auswahl, ohne den Dialog zu verlassen
    const favKnopf = el('button', { type: 'button', class: 'tag-wahl fav-wahl' });
    const favZeigen = () => {
      const m = stand.favoriten || 0, alle = m >= n;
      favKnopf.className = 'tag-wahl fav-wahl' + (alle ? ' an' : m ? ' teil' : '');
      favKnopf.setAttribute('aria-pressed', alle ? 'true' : m ? 'mixed' : 'false');
      favKnopf.title = alle ? (n === 1 ? 'Ist Favorit – antippen entfernt das Herz' : 'Alle sind Favoriten – antippen entfernt das Herz bei allen')
        : m ? `${m} von ${n} sind Favoriten – antippen macht alle zu Favoriten` : 'Antippen markiert als Favorit';
      favKnopf.replaceChildren(...[el('span', { class: 'fav-herz', 'aria-hidden': 'true', text: m ? '♥' : '♡' }),
        alle ? (n === 1 ? 'Favorit' : 'Alle Favoriten') : 'Als Favorit markieren',
        m && !alle ? el('span', { class: 'tag-zahl', text: `${m}/${n}` }) : null].filter((k) => k != null));
    };
    favKnopf.addEventListener('click', async () => {
      const an = (stand.favoriten || 0) < n;
      favKnopf.disabled = true;
      if (await favoritSetzen(ids, an)) { stand.favoriten = an ? n : 0; geaendert = true; favZeigen(); }
      favKnopf.disabled = false;
    });
    favZeigen();
    const dlg = el('dialog', { class: 'dialog tag-dialog' },
      el('h2', { text: titel || (n === 1 ? 'Tags für diese Datei' : `Tags für ${dateienText(n)}`) }),
      el('div', { class: 'fav-zeile' }, favKnopf),
      el('p', { class: 'hinweis klein', text: n === 1 ? 'Antippen setzt oder entfernt einen Tag.'
        : 'Antippen setzt den Tag bei allen gewählten Dateien; ist er schon bei allen gesetzt, wird er bei allen entfernt.' }),
      suche, liste,
      el('div', { class: 'dialog-knoepfe' },
        el('a', { class: 'knopf', href: '#/tags', text: 'Tags verwalten', onclick: () => dlg.close() }),
        el('button', { class: 'knopf haupt', type: 'button', text: 'Fertig', onclick: () => dlg.close() })));

    const anzahlMit = (t) => stand.tags[t.id] || 0;
    const zeigen = () => {
      const s = suche.value.trim().toLowerCase();
      const treffer = tags.filter((t) => !s || t.name.toLowerCase().includes(s))
        .sort((a, b) => (anzahlMit(b) > 0) - (anzahlMit(a) > 0) || a.name.localeCompare(b.name, 'de'));
      const kinder = treffer.map((t) => {
        const m = anzahlMit(t), alle = m >= n;
        return el('button', { type: 'button', class: 'tag-wahl' + (alle ? ' an' : m ? ' teil' : ''), 'aria-pressed': alle ? 'true' : m ? 'mixed' : 'false',
          style: `--tagfarbe:${t.farbe || '#a8b4c4'}`, title: m && !alle ? `bei ${m} von ${n} gesetzt` : '',
          onclick: () => setzen(t, !alle) },
          el('span', { class: 'tag-haken', 'aria-hidden': 'true', text: alle ? '✓' : m ? '–' : '' }), t.name,
          m && !alle ? el('span', { class: 'tag-zahl', text: `${m}/${n}` }) : null);
      });
      const roh = suche.value.trim();
      if (roh && !tags.some((t) => t.name.toLowerCase() === roh.toLowerCase())) {
        kinder.unshift(el('button', { type: 'button', class: 'tag-wahl neu', onclick: () => neu(roh) }, `＋ Neuer Tag „${roh}“`));
      }
      if (!kinder.length) kinder.push(el('p', { class: 'hinweis klein', text: 'Noch keine Tags. Tippe oben einen Namen ein, z. B. „Auto“.' }));
      liste.replaceChildren(...kinder);
    };
    const setzen = async (t, hinzu) => {
      try {
        await postJson('/api/tags/zuweisen', { ids, tag_ids: [t.id], hinzu });
        stand.tags[t.id] = hinzu ? n : 0; geaendert = true; zeigen();
      } catch (e) { alert(e.message); }
    };
    const neu = async (name) => {
      try {
        const { id } = await postJson('/api/tags/anlegen', { name });
        tags = await alleTags();
        suche.value = '';
        await setzen(tags.find((t) => t.id === id), true);
        suche.focus();
      } catch (e) { alert(e.message); }
    };
    suche.addEventListener('input', zeigen);
    suche.addEventListener('keydown', (e) => {   // Enter: ersten Treffer bzw. neuen Tag nehmen
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const erster = liste.querySelector('.tag-wahl');
      if (erster) erster.click();
    });
    dlg.addEventListener('close', () => {
      dlg.remove();
      if (geaendert) meldung(`Tags und Favoriten gespeichert (${dateienText(n)}).`);
      fertig(geaendert);
    });
    document.body.append(dlg); zeigen(); dlg.showModal(); suche.focus();
  });
}

/** Favorit (Herz) für Dateien setzen oder entfernen. */
export async function favoritSetzen(ids, an) {
  try { await postJson('/api/favorit', { ids, an }); return true; }
  catch (e) { alert(e.message); return false; }
}
