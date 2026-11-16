// Géométrie des lignes tracées sur les images et calcul automatique de la transcription.
//
// Coordonnées : fractions de l'image (0–1), converties en pixels avec la taille
// naturelle de l'image (largeur_px, hauteur_px), puis en mm avec l'échelle tracée.
// Une ligne est soit un contour fermé autour de la rangée (son bord droit est la
// fin de ligne), soit une ligne de base ouverte tracée de gauche à droite (son
// dernier point est la fin de ligne). La position d'un signe est sa distance à la
// fin de ligne, en mm : elle range la transcription et permet de reconnaître le
// même signe d'une image à l'autre. Sans barre d'échelle, une échelle provisoire
// est déduite de la hauteur des cadres.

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

// Contour fermé : au moins trois points et le dernier revient près du premier.
export function estFermee(points, [W, H] = [1, 1]) {
  if (!points || points.length < 3) return false;
  const P = points.map((p) => [p.x * W, p.y * H]);
  const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
  const diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  return Math.hypot(P[0][0] - P[P.length - 1][0], P[0][1] - P[P.length - 1][1]) < 0.15 * diag;
}

// Axe principal d'un nuage de points (orienté vers la droite).
function axe(P) {
  const c = [moyenne(P.map((p) => p[0])), moyenne(P.map((p) => p[1]))];
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of P) { sxx += (x - c[0]) ** 2; syy += (y - c[1]) ** 2; sxy += (x - c[0]) * (y - c[1]); }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let u = [Math.cos(a), Math.sin(a)];
  if (u[0] < 0) u = [-u[0], -u[1]];
  return { c, u };
}

function dansPolygone([x, y], P) {
  let dedans = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, yi] = P[i], [xj, yj] = P[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dedans = !dedans;
  }
  return dedans;
}

// Position d'un point par rapport à une ligne : distance à la fin de ligne et éloignement (px).
export function positionSurLigne(lg, pt, d) {
  const [W, H] = d;
  if (estFermee(lg.points, d)) {
    const P = lg.points.map((p) => [p.x * W, p.y * H]);
    const q = [pt.x * W, pt.y * H];
    const { c, u } = axe(P);
    const t = (v) => (v[0] - c[0]) * u[0] + (v[1] - c[1]) * u[1];
    const fin = Math.max(...P.map(t));
    const dist = dansPolygone(q, P) ? 0 : projeter([...lg.points, lg.points[0]], pt, d).dist;
    return { fin_px: fin - t(q), dist };
  }
  const pr = projeter(lg.points, pt, d);
  return { fin_px: pr.L - pr.s, dist: pr.dist };
}

// Point de la ligne où se trouve la fin de ligne (pour l'étiquette).
export function pointFin(lg, d = [1, 1]) {
  if (!estFermee(lg.points, d)) return lg.points[lg.points.length - 1];
  return lg.points.reduce((a, b) => (b.x > a.x ? b : a));
}

// Ligne de l'image qui contient le cadre, sinon la plus proche à moins d'une hauteur de cadre.
export function ligneProche(E, im, cadre) {
  const d = dims(im);
  if (!d) return null;
  const tol = Math.max(cadre.h * d[1], 8);
  let best = null;
  for (const lg of E.lignes.filter((l) => l.image === im.id && l.points?.length >= 2)) {
    const dist = Math.min(positionSurLigne(lg, pieds(cadre), d).dist, positionSurLigne(lg, centre(cadre), d).dist);
    if (dist <= tol && (!best || dist < best.dist)) best = { ligne: lg, dist };
  }
  return best?.ligne || null;
}

// Échelle d'une image : la barre tracée, sinon une estimation d'après la hauteur des cadres.
export function echelleImage(E, im) {
  const k = pxParMm(im);
  if (k) return { k, provisoire: false };
  const d = dims(im);
  if (!d) return null;
  const hs = E.preuves.filter((p) => p.image === im.id && p.ligne).map((p) => p.cadre.h * d[1]).sort((a, b) => a - b);
  if (!hs.length) return null;
  const refs = E.signes.map((s) => +s.mesures?.hauteur_mm).filter((v) => v > 0);
  return { k: hs[Math.floor(hs.length / 2)] / (refs.length ? moyenne(refs) : 2.8), provisoire: true };
}

// Position d'un cadre : distance à la fin de ligne et largeur, en mm ; null sans ligne ni taille d'image.
export function geometrieCadre(E, imageId, ligneId, cadre) {
  const lg = E.lignes.find((l) => l.id === ligneId);
  const im = E.images.find((i) => i.id === imageId);
  const d = dims(im);
  if (!lg || !d || lg.points?.length < 2) return null;
  const ech = echelleImage(E, im) || { k: d[1] / 100, provisoire: true };
  const pos = positionSurLigne(lg, estFermee(lg.points, d) ? centre(cadre) : pieds(cadre), d);
  return { fin_mm: pos.fin_px / ech.k, largeur_mm: (cadre.l * d[0]) / ech.k, rangee: lg.rangee, provisoire: ech.provisoire };
}

export const geometriePreuve = (E, p) => (p.ligne ? geometrieCadre(E, p.image, p.ligne, p.cadre) : null);

export const largeurSigne = (s) => +s.mesures?.largeur_mm || s.largeur_cadre_mm || 0;

// Pas moyen d'une lettre (largeur moyenne des signes placés + environ 20 % d'interlettre), en mm.
// Un signe lu comme deux lettres compte pour deux.
const lettresRetenues = (s) => Math.max(1, [...((s.alternatives || []).find((a) => !a.ecartee)?.lettre || '')].filter((c) => /\p{L}/u.test(c)).length);
export function pasLettre(E) {
  const ss = E.signes.filter((s) => s.type !== 'lacune' && s.fin_mm != null && largeurSigne(s) > 0);
  if (!ss.length) return null;
  const n = ss.reduce((t, s) => t + lettresRetenues(s), 0);
  return (ss.reduce((t, s) => t + largeurSigne(s), 0) / n) * 1.2;
}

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
    if (s.type === 'lacune') {
      // Lacune marquée sur une image : sa position suit la ligne et l'échelle.
      const g = s.zone ? geometrieCadre(E, s.zone.image, s.zone.ligne, s.zone.cadre) : null;
      if (!g) continue;
      const fin = r2(g.fin_mm), larg = Math.round(g.largeur_mm * 10) / 10;
      if (s.fin_mm !== fin || s.ordre !== -fin || s.rangee !== g.rangee || s.lacune?.largeur_mm !== larg || !!s.fin_provisoire !== g.provisoire) {
        s.lacune ||= {};
        Object.assign(s, { fin_mm: fin, ordre: -fin, rangee: g.rangee, fin_provisoire: g.provisoire });
        s.lacune.largeur_mm = larg;
        maj.push(s);
      }
      continue;
    }
    const gs = geos.get(s.id);
    if (gs?.length) {
      const fiables = gs.filter((g) => !g.provisoire);
      const prov = !fiables.length;
      if (!prov) gs.splice(0, gs.length, ...fiables);
      const fin = r2(moyenne(gs.map((g) => g.fin_mm)));
      const larg = r2(moyenne(gs.map((g) => g.largeur_mm)));
      const comptes = {};
      gs.forEach((g) => (comptes[g.rangee] = (comptes[g.rangee] || 0) + 1));
      const rang = +Object.entries(comptes).sort((a, b) => b[1] - a[1])[0][0];
      if (s.fin_mm !== fin || s.largeur_cadre_mm !== larg || s.rangee !== rang || s.ordre !== -fin || !!s.fin_provisoire !== prov) {
        Object.assign(s, { fin_mm: fin, largeur_cadre_mm: larg, rangee: rang, ordre: -fin, fin_provisoire: prov });
        maj.push(s);
      }
    } else if (s.fin_mm != null) {
      delete s.fin_mm;
      delete s.largeur_cadre_mm;
      delete s.fin_provisoire;
      maj.push(s);
    }
  }

  // Lacunes : entre deux signes placés et entre le dernier signe et la fin de ligne.
  const places = E.signes.filter((s) => s.type !== 'lacune' && s.fin_mm != null);
  const pas = pasLettre(E);
  const voulues = new Map();
  if (pas) {
    for (const r of new Set(places.map((s) => s.rangee))) {
      const l = places.filter((s) => s.rangee === r).sort((a, b) => b.fin_mm - a.fin_mm); // de gauche à droite
      // Lacunes saisies, marquées sur une image ou automatiques supprimées (ignoree) : elles bloquent l'estimation.
      const verrouillees = E.signes.filter((s) => s.type === 'lacune' && s.rangee === r && !s.auto);
      for (let i = 0; i < l.length; i++) {
        const a = l[i], b = l[i + 1];
        const g = a.fin_mm - largeurSigne(a) / 2;
        const d = b ? b.fin_mm + largeurSigne(b) / 2 : 0;
        const ecart = g - d;
        const n = ecart / pas;
        if (n < 0.7) continue;
        if (verrouillees.some((v) => (v.zone && v.fin_mm != null
          ? v.fin_mm - v.lacune.largeur_mm / 2 < g && v.fin_mm + v.lacune.largeur_mm / 2 > d
          : -v.ordre <= g && -v.ordre >= d))) continue;
        const c = (g + d) / 2;
        const min = Math.max(1, Math.floor(n * 0.8));
        const max = Math.max(min, Math.ceil(n * 1.2));
        const id = `s-auto-r${r}-${Math.round(c * 10)}`;
        voulues.set(id, {
          id, type: 'lacune', auto: true, rangee: r, ordre: -r2(c),
          lacune: {
            min, max, largeur_mm: Math.round(ecart * 10) / 10,
            note: `Estimée automatiquement ${b ? 'entre deux signes cadrés' : 'avant la fin de ligne'} : ${fr(ecart)} mm ÷ pas moyen ${fr(pas, 2)} mm ≈ ${fr(n)} lettres${a.fin_provisoire || b?.fin_provisoire ? ' (échelle provisoire)' : ''}. Modifier cette lacune la fige.`,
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
