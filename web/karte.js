// Karte: Aufnahmen mit GPS-Position auf einer OpenStreetMap-Karte. Selbst gebaut, ohne fremde Bibliothek.
// Nur die Kartenbilder (Kacheln) kommen aus dem Internet; Positionen und Fotos bleiben auf dem PC.
const KACHEL = 256;
const KACHEL_URL = (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
const ZMIN = 1, ZMAX = 18, RASTER = 70;   // Punkte, die näher als RASTER Pixel beieinander liegen, werden zusammengefasst

// Kartenzustand bleibt erhalten, wenn man zwischendurch in einen Ordner oder ins Vollbild wechselt
let ansicht = null;   // {z, cx, cy}: Zoomstufe und Mittelpunkt in Weltkoordinaten (0..1)
let punkte = [];      // [{id, x, y}] in Weltkoordinaten (0..1)
let uhr = null;

const weltX = (lon) => (lon + 180) / 360;
const weltY = (lat) => { const s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };

/** Kleiner Kartenausschnitt mit Stecknadel für den Infobereich im Vollbild (ohne Ziehen/Zoomen). */
export function miniKarte(lat, lon, z = 14) {
  const box = document.createElement('div'); box.className = 'mini-karte';
  const ebene = document.createElement('div'); ebene.className = 'mini-karte-ebene';   // Ursprung = Bildmitte = Aufnahmeort
  const welt = KACHEL * 2 ** z, px = weltX(lon) * welt, py = weltY(lat) * welt, n = 2 ** z;
  const tx0 = Math.floor(px / KACHEL), ty0 = Math.floor(py / KACHEL);
  for (let ty = ty0 - 1; ty <= ty0 + 1; ty++) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = tx0 - 2; tx <= tx0 + 2; tx++) {
      const img = document.createElement('img');
      img.className = 'karte-kachel'; img.alt = ''; img.draggable = false; img.loading = 'lazy';
      img.src = KACHEL_URL(z, ((tx % n) + n) % n, ty);
      img.style.transform = `translate(${Math.round(tx * KACHEL - px)}px, ${Math.round(ty * KACHEL - py)}px)`;
      img.addEventListener('error', () => img.classList.add('fehlt'), { once: true });
      ebene.append(img);
    }
  }
  const nadel = document.createElement('span'); nadel.className = 'mini-karte-nadel'; nadel.setAttribute('aria-hidden', 'true');
  box.append(ebene, nadel);
  return box;
}

export async function zeigeKarte(inhalt, { el, setzePfad, setzeReiter, holeJson, postJson, raster, titel, zahl, anzahlText, auswaehlenKnopf, groessenSchalter, vorschauUrl, fokus = null }) {
  setzeReiter('karte'); setzePfad(fokus ? [{ name: 'Karte', href: '#/karte' }, { name: 'Aufnahmeort' }] : [{ name: 'Karte' }]);
  clearTimeout(uhr);
  const daten = await holeJson('/api/karte');
  const stand = el('p', { class: 'hinweis klein', role: 'status' });
  const flaeche = el('div', { class: 'landkarte', tabindex: '0', 'aria-label': 'Karte. Ziehen verschiebt, Mausrad oder + / − zoomt.' });
  const kacheln = el('div', { class: 'karte-kacheln' });
  const marken = el('div', { class: 'karte-marken' });
  const plus = el('button', { type: 'button', class: 'karte-zoom', 'aria-label': 'Hineinzoomen', text: '+' });
  const minus = el('button', { type: 'button', class: 'karte-zoom', 'aria-label': 'Herauszoomen', text: '−' });
  const quelle = el('div', { class: 'karte-quelle' }, 'Karte: ', el('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer', text: '© OpenStreetMap-Mitwirkende' }));
  flaeche.append(kacheln, marken, el('div', { class: 'karte-zoomknoepfe' }, plus, minus), quelle);
  const unten = el('div', { class: 'karte-auswahl' });
  inhalt.replaceChildren(titel('Karte', null), stand, flaeche,
    el('p', { class: 'hinweis klein', text: 'Die Kartenbilder lädt der Browser von OpenStreetMap aus dem Internet. Dabei sieht OpenStreetMap deine IP-Adresse und welche Gegend du ansiehst. Deine Fotos und ihre Positionen verlassen den PC nicht.' }),
    unten);

  const setzePunkte = (liste) => { punkte = liste.map(([id, lat, lon]) => ({ id, x: weltX(lon), y: weltY(lat) })); };
  setzePunkte(daten.punkte);
  const standZeigen = (z) => {
    stand.textContent = z.laeuft ? `GPS-Daten werden gelesen … ${zahl(z.fertig)} von ${zahl(z.gesamt)} Dateien (läuft im Hintergrund, die Karte füllt sich nach und nach).`
      : punkte.length ? `${zahl(punkte.length)} Aufnahmen mit Ortsangabe. Antippen zeigt die Bilder darunter.` : 'Keine Aufnahmen mit Ortsangabe gefunden.';
  };
  standZeigen(daten.zustand);

  // Erste Ansicht: alle Punkte passend einrahmen (ohne Punkte: Mitteleuropa)
  const groesse = () => ({ b: flaeche.clientWidth || 800, h: flaeche.clientHeight || 500 });
  // Neu einrahmen auch, wenn sich die Breite stark geändert hat (z. B. Handy gedreht, Fenster verkleinert)
  if (!ansicht || Math.abs(groesse().b - ansicht.b) > ansicht.b * 0.3) {
    if (punkte.length) {
      const xs = punkte.map((p) => p.x), ys = punkte.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const { b, h } = groesse();
      let z = ZMAX;
      while (z > ZMIN && ((x1 - x0) * KACHEL * 2 ** z > b * 0.85 || (y1 - y0) * KACHEL * 2 ** z > h * 0.85)) z--;
      ansicht = { z: Math.min(z, 15), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
    } else ansicht = { z: 5, cx: weltX(10.4), cy: weltY(51.1) };
    ansicht.b = groesse().b;
  }
  // Aus dem Vollbild („Auf der Karte zeigen“): nah an den Aufnahmeort heran
  const fokusPunkt = fokus ? punkte.find((p) => p.id === fokus) : null;
  if (fokusPunkt) ansicht = { z: 16, cx: fokusPunkt.x, cy: fokusPunkt.y, b: groesse().b };
  let fokusGruppe = null;

  const imBild = new Map();   // Schlüssel z/x/y -> <img>
  function zeichnen() {
    const { b, h } = groesse(); const { z } = ansicht; const welt = KACHEL * 2 ** z;
    const links = ansicht.cx * welt - b / 2, oben = ansicht.cy * welt - h / 2;
    // Kacheln
    const n = 2 ** z, brauche = new Set();
    for (let ty = Math.floor(oben / KACHEL); ty <= Math.floor((oben + h) / KACHEL); ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = Math.floor(links / KACHEL); tx <= Math.floor((links + b) / KACHEL); tx++) {
        const key = `${z}/${tx}/${ty}`; brauche.add(key);
        let img = imBild.get(key);
        if (!img) {
          img = el('img', { class: 'karte-kachel', alt: '', draggable: 'false', src: KACHEL_URL(z, ((tx % n) + n) % n, ty) });
          img.addEventListener('error', () => { img.classList.add('fehlt'); stand.textContent = 'Kartenbilder konnten nicht geladen werden. Besteht eine Internetverbindung?'; }, { once: true });
          imBild.set(key, img); kacheln.append(img);
        }
        img.style.transform = `translate(${Math.round(tx * KACHEL - links)}px, ${Math.round(ty * KACHEL - oben)}px)`;
      }
    }
    for (const [key, img] of imBild) if (!brauche.has(key)) { img.remove(); imBild.delete(key); }
    // Punkte zu Gruppen zusammenfassen (Raster in Bildschirm-Pixeln)
    const gruppen = new Map();
    for (const p of punkte) {
      const px = p.x * welt - links, py = p.y * welt - oben;
      if (px < -RASTER || py < -RASTER || px > b + RASTER || py > h + RASTER) continue;
      const key = `${Math.floor((p.x * welt) / RASTER)}:${Math.floor((p.y * welt) / RASTER)}`;
      let g = gruppen.get(key);
      if (!g) { g = { ids: [], sx: 0, sy: 0 }; gruppen.set(key, g); }
      g.ids.push(p.id); g.sx += px; g.sy += py;
    }
    const frag = document.createDocumentFragment();
    fokusGruppe = null;
    for (const g of gruppen.values()) {
      const n2 = g.ids.length, istFokus = fokusPunkt && g.ids.includes(fokusPunkt.id);
      if (istFokus) fokusGruppe = g;
      const m = el('button', { type: 'button', class: 'karte-marke' + (istFokus ? ' fokus' : ''), title: `${anzahlText(n2)} hier – antippen zeigt sie`,
        'aria-label': `${anzahlText(n2)} hier` },
        el('img', { src: vorschauUrl(g.ids[0]), alt: '', loading: 'lazy', draggable: 'false' }),
        n2 > 1 ? el('span', { class: 'karte-zahl', text: n2 > 999 ? Math.round(n2 / 1000) + 'k' : String(n2) }) : null);
      m.style.transform = `translate(${Math.round(g.sx / n2 - 22)}px, ${Math.round(g.sy / n2 - 22)}px)`;
      m.addEventListener('click', (e) => { if (gezogen) { e.preventDefault(); return; } zeigeDateien(g.ids); });
      frag.append(m);
    }
    marken.replaceChildren(frag);
  }

  async function zeigeDateien(ids, { scrollen = true } = {}) {
    unten.replaceChildren(el('p', { class: 'hinweis', text: 'Wird geladen …' }));
    let dateien;
    try { dateien = await postJson('/api/dateien/liste', { ids: ids.slice(0, 5000) }); }
    catch (e) { unten.replaceChildren(el('p', { class: 'hinweis', text: e.message })); return; }
    dateien.sort((a, b) => (b.d || '').localeCompare(a.d || ''));
    unten.replaceChildren(el('div', { class: 'titelzeile' }, el('h2', { text: 'An dieser Stelle' }),
      el('span', { class: 'zahl', text: anzahlText(dateien.length) }), el('span', { class: 'titel-knoepfe' }, groessenSchalter(dateien), auswaehlenKnopf())),
      raster(dateien, { monatsKoepfe: true }));
    if (scrollen) unten.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function zoomen(neu, fx, fy) {   // fx/fy: Bildschirmpunkt, der beim Zoomen an seiner Stelle bleibt
    neu = Math.max(ZMIN, Math.min(ZMAX, neu));
    if (neu === ansicht.z) return;
    const { b, h } = groesse();
    fx ??= b / 2; fy ??= h / 2;
    const alt = KACHEL * 2 ** ansicht.z, nw = KACHEL * 2 ** neu;
    const wx = ansicht.cx + (fx - b / 2) / alt, wy = ansicht.cy + (fy - h / 2) / alt;
    ansicht = { z: neu, cx: wx - (fx - b / 2) / nw, cy: wy - (fy - h / 2) / nw, b };
    zeichnen();
  }
  plus.addEventListener('click', () => zoomen(ansicht.z + 1));
  minus.addEventListener('click', () => zoomen(ansicht.z - 1));
  flaeche.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = flaeche.getBoundingClientRect();
    zoomen(ansicht.z + (e.deltaY < 0 ? 1 : -1), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  flaeche.addEventListener('dblclick', (e) => { const r = flaeche.getBoundingClientRect(); zoomen(ansicht.z + 1, e.clientX - r.left, e.clientY - r.top); });
  flaeche.addEventListener('keydown', (e) => {
    const s = 80 / (KACHEL * 2 ** ansicht.z);
    if (e.key === '+') zoomen(ansicht.z + 1); else if (e.key === '-') zoomen(ansicht.z - 1);
    else if (e.key === 'ArrowLeft') ansicht.cx -= s; else if (e.key === 'ArrowRight') ansicht.cx += s;
    else if (e.key === 'ArrowUp') ansicht.cy -= s; else if (e.key === 'ArrowDown') ansicht.cy += s; else return;
    e.preventDefault(); zeichnen();
  });

  // Ziehen (Maus/Finger) und Zwei-Finger-Zoom
  const zeiger = new Map(); let gezogen = false, start = null, abstand0 = 0;
  const abstand = () => { const [a, b2] = [...zeiger.values()]; return Math.hypot(a.x - b2.x, a.y - b2.y); };
  flaeche.addEventListener('pointerdown', (e) => {
    zeiger.set(e.pointerId, { x: e.clientX, y: e.clientY });
    gezogen = false; start = { x: e.clientX, y: e.clientY, cx: ansicht.cx, cy: ansicht.cy };
    if (zeiger.size === 2) abstand0 = abstand();
  });
  flaeche.addEventListener('pointermove', (e) => {
    if (!zeiger.has(e.pointerId)) return;
    zeiger.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (zeiger.size === 2) {   // Zwei Finger: auseinander = näher heran
      const a = abstand(); const r = flaeche.getBoundingClientRect();
      const [p1, p2] = [...zeiger.values()]; const mx = (p1.x + p2.x) / 2 - r.left, my = (p1.y + p2.y) / 2 - r.top;
      if (a / abstand0 > 1.5) { zoomen(ansicht.z + 1, mx, my); abstand0 = a; }
      else if (a / abstand0 < 0.67) { zoomen(ansicht.z - 1, mx, my); abstand0 = a; }
      gezogen = true; return;
    }
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!gezogen && Math.hypot(dx, dy) < 6) return;
    if (!gezogen) flaeche.setPointerCapture?.(e.pointerId);
    gezogen = true;
    const welt = KACHEL * 2 ** ansicht.z;
    ansicht.cx = start.cx - dx / welt; ansicht.cy = Math.max(0, Math.min(1, start.cy - dy / welt));
    zeichnen();
  });
  const ende = (e) => { zeiger.delete(e.pointerId); if (zeiger.size < 2) abstand0 = 0; if (!zeiger.size) { start = null; setTimeout(() => { gezogen = false; }, 0); } };
  flaeche.addEventListener('pointerup', ende); flaeche.addEventListener('pointercancel', ende);
  new ResizeObserver(() => { if (flaeche.isConnected) zeichnen(); }).observe(flaeche);
  zeichnen();
  if (fokus && !fokusPunkt) stand.textContent = 'Für dieses Bild ist keine Position bekannt.';
  if (fokusGruppe) zeigeDateien(fokusGruppe.ids, { scrollen: false });   // Bilder an diesem Ort gleich darunter zeigen

  // Liest der Server noch GPS-Daten, die Karte alle paar Sekunden auffrischen
  const nachladen = async () => {
    if (!flaeche.isConnected) return;
    try { const d = await holeJson('/api/karte'); setzePunkte(d.punkte); standZeigen(d.zustand); zeichnen(); if (d.zustand.laeuft) uhr = setTimeout(nachladen, 4000); }
    catch { uhr = setTimeout(nachladen, 8000); }
  };
  if (daten.zustand.laeuft) uhr = setTimeout(nachladen, 3000);
}
