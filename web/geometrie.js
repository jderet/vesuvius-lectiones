// Géométrie des lignes tracées sur les images et calcul automatique de la transcription.
//
// Coordonnées : fractions de l'image (0–1), converties en pixels avec la taille
// naturelle de l'image (largeur_px, hauteur_px), puis en mm avec l'échelle tracée.
// Une ligne est une ligne de base brisée tracée de gauche à droite ; son dernier
// point est la fin de ligne. La position d'un signe est sa distance à la fin de
// ligne, en mm, mesurée le long de la ligne : elle permet de reconnaître le même
// signe d'une image à l'autre.

export const fr = (v, d = 1) => (v == null ? '' : (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ','));
const moyenne = (l) => l.reduce((a, b) => a + b, 0) / l.length;
const r2 = (v) => Math.round(v * 100) / 100;

export const dims = (im) => (im?.largeur_px && im?.hauteur_px ? [im.largeur_px, im.hauteur_px] : null);

export function pxParMm(im) {
  const d = dims(im);
  const e = im?.echelle;
  if (!d || !e || !(e.mm > 0)) return null;
  const L = Math.hypot((e.x2 - e.x1) * d[0], (e.y2 - e.y1) * d[1]);
  return L > 0 ? L / e.mm : null;
}

// Projette un point sur la ligne brisée : abscisse curviligne s, distance, longueur totale (px).
export function projeter(points, pt, [W, H]) {
  const P = points.map((p) => [p.x * W, p.y * H]);
  const q = [pt.x * W, pt.y * H];
  let cumul = 0;
  let best = { dist: Infinity, s: 0 };
  for (let i = 0; i < P.length - 1; i++) {
    const [ax, ay] = P[i];
    const dx = P[i + 1][0] - ax, dy = P[i + 1][1] - ay;
    const len = Math.hypot(dx, dy);
    const t = len ? Math.min(1, Math.max(0, ((q[0] - ax) * dx + (q[1] - ay) * dy) / (len * len))) : 0;
    const dist = Math.hypot(q[0] - (ax + t * dx), q[1] - (ay + t * dy));
    if (dist < best.dist) best = { dist, s: cumul + t * len };
    cumul += len;
  }
  return { ...best, L: cumul };
}

const pieds = (c) => ({ x: c.x + c.l / 2, y: c.y + c.h });
const centre = (c) => ({ x: c.x + c.l / 2, y: c.y + c.h / 2 });

// Ligne de l'image la plus proche d'un cadre (pied ou centre du cadre à moins d'une hauteur de cadre).
export function ligneProche(E, im, cadre) {
  const d = dims(im);
  if (!d) return null;
  const tol = Math.max(cadre.h * d[1], 8);
  let best = null;
  for (const lg of E.lignes.filter((l) => l.image === im.id && l.points?.length >= 2)) {
    const dist = Math.min(projeter(lg.points, pieds(cadre), d).dist, projeter(lg.points, centre(cadre), d).dist);
    if (dist <= tol && (!best || dist < best.dist)) best = { ligne: lg, dist };
  }
  return best?.ligne || null;
}

// Position d'un cadre : distance à la fin de ligne et largeur, en mm ; null sans ligne, taille ou échelle.
export function geometrieCadre(E, imageId, ligneId, cadre) {
  const lg = E.lignes.find((l) => l.id === ligneId);
  const im = E.images.find((i) => i.id === imageId);
  const d = dims(im);
  const k = pxParMm(im);
  if (!lg || !d || !k || lg.points?.length < 2) return null;
  const pr = projeter(lg.points, pieds(cadre), d);
  return { fin_mm: (pr.L - pr.s) / k, largeur_mm: (cadre.l * d[0]) / k, rangee: lg.rangee };
}

export const geometriePreuve = (E, p) => (p.ligne ? geometrieCadre(E, p.image, p.ligne, p.cadre) : null);

export const largeurSigne = (s) => +s.mesures?.largeur_mm || s.largeur_cadre_mm || 0;

// Signe déjà placé le plus proche de la position d'un nouveau cadre, sur la même rangée,
// en écartant les signes qui ont déjà un cadre sur cette image.
export function signeCorrespondant(E, geo, imageId, preuveId) {
  if (!geo) return null;
  const places = E.signes.filter((s) => s.type !== 'lacune' && s.rangee === geo.rangee && s.fin_mm != null);
  const ws = places.map(largeurSigne).filter((v) => v > 0);
  const tol = Math.max(0.8, ws.length ? 0.5 * moyenne(ws) : 0.8);
  let best = null;
  for (const s of places) {
    if (E.preuves.some((p) => p.signe === s.id && p.image === imageId && p.id !== preuveId)) continue;
    const ecart = Math.abs(s.fin_mm - geo.fin_mm);
    if (ecart <= tol && (!best || ecart < best.ecart)) best = { signe: s, ecart };
  }
  return best;
}

// Recalcule la position des signes cadrés sur des lignes et les lacunes automatiques.
// Renvoie les signes à enregistrer et les identifiants de lacunes à supprimer.
export function recalculer(E, auteur, date) {
  const maj = [];
  const suppr = [];
  const geos = new Map();
  for (const p of E.preuves) {
    const g = geometriePreuve(E, p);
    if (!g) continue;
    if (!geos.has(p.signe)) geos.set(p.signe, []);
    geos.get(p.signe).push(g);
  }
  for (const s of E.signes) {
    if (s.type === 'lacune') continue;
    const gs = geos.get(s.id);
    if (gs?.length) {
      const fin = r2(moyenne(gs.map((g) => g.fin_mm)));
      const larg = r2(moyenne(gs.map((g) => g.largeur_mm)));
      const comptes = {};
      gs.forEach((g) => (comptes[g.rangee] = (comptes[g.rangee] || 0) + 1));
      const rang = +Object.entries(comptes).sort((a, b) => b[1] - a[1])[0][0];
      if (s.fin_mm !== fin || s.largeur_cadre_mm !== larg || s.rangee !== rang || s.ordre !== -fin) {
        Object.assign(s, { fin_mm: fin, largeur_cadre_mm: larg, rangee: rang, ordre: -fin });
        maj.push(s);
      }
    } else if (s.fin_mm != null) {
      delete s.fin_mm;
      delete s.largeur_cadre_mm;
      maj.push(s);
    }
  }

  // Lacunes : entre deux signes placés et entre le dernier signe et la fin de ligne.
  const places = E.signes.filter((s) => s.type !== 'lacune' && s.fin_mm != null);
  const ws = places.map(largeurSigne).filter((v) => v > 0);
  const voulues = new Map();
  if (ws.length) {
    const pas = moyenne(ws) * 1.2; // largeur moyenne + environ 20 % d'interlettre
    for (const r of new Set(places.map((s) => s.rangee))) {
      const l = places.filter((s) => s.rangee === r).sort((a, b) => b.fin_mm - a.fin_mm); // de gauche à droite
      const verrouillees = E.signes.filter((s) => s.type === 'lacune' && s.rangee === r && !s.auto);
      for (let i = 0; i < l.length; i++) {
        const a = l[i], b = l[i + 1];
        const g = a.fin_mm - largeurSigne(a) / 2;
        const d = b ? b.fin_mm + largeurSigne(b) / 2 : 0;
        const ecart = g - d;
        const n = ecart / pas;
        if (n < 0.7) continue;
        if (verrouillees.some((v) => -v.ordre <= g && -v.ordre >= d)) continue;
        const c = (g + d) / 2;
        const min = Math.max(1, Math.floor(n * 0.8));
        const max = Math.max(min, Math.ceil(n * 1.2));
        const id = `s-auto-r${r}-${Math.round(c * 10)}`;
        voulues.set(id, {
          id, type: 'lacune', auto: true, rangee: r, ordre: -r2(c),
          lacune: {
            min, max, largeur_mm: Math.round(ecart * 10) / 10,
            note: `Estimée automatiquement ${b ? 'entre deux signes cadrés' : 'avant la fin de ligne'} : ${fr(ecart)} mm ÷ pas moyen ${fr(pas, 2)} mm ≈ ${fr(n)} lettres. Modifier cette lacune la fige.`,
          },
          cree_par: auteur, cree_le: date,
        });
      }
    }
  }
  for (const s of E.signes) if (s.type === 'lacune' && s.auto && !voulues.has(s.id)) suppr.push(s.id);
  for (const [id, v] of voulues) {
    const ex = E.signes.find((s) => s.id === id);
    if (ex && ex.ordre === v.ordre && ex.rangee === v.rangee && JSON.stringify(ex.lacune) === JSON.stringify(v.lacune)) continue;
    if (ex) Object.assign(ex, v); else E.signes.push(v);
    maj.push(ex || v);
  }
  return { maj, suppr };
}
