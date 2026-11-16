// vesuvius-lectiones — interface locale (sans dépendance).

import { vueEdition } from './edition.js';
import { vueOpus } from './opus.js';
import { dims, echelleImage, estFermee, fr, geometrieCadre, geometriePreuve, ligneProche, pasLettre, pointFin, positionSurLigne, pxParMm, recalculer, signeCorrespondant } from './geometrie.js';

const TRANSLIT = { a: 'Α', b: 'Β', g: 'Γ', d: 'Δ', e: 'Ε', z: 'Ζ', h: 'Η', q: 'Θ', i: 'Ι', k: 'Κ', l: 'Λ', m: 'Μ', n: 'Ν', c: 'Ξ', o: 'Ο', p: 'Π', r: 'Ρ', s: 'Σ', j: 'Ϲ', t: 'Τ', u: 'Υ', f: 'Φ', x: 'Χ', y: 'Ψ', w: 'Ω' };
const PALETTE = 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣϹΤΥΦΧΨΩ';
const STATUTS = { sure: 'sûre', pointee: 'douteuse (pointée)', trace: 'trace illisible' };
const SENS = { pour: 'pour', contre: 'contre', observation: 'observation' };
const POINT = '̣';

let E = { auteur: '', images: [], signes: [], preuves: [], rangees: [], projet: [], lignes: [], propositions: [] };
const ui = { vue: 'transcription', image: null, signe: null, preuve: null, zoom: 1, historique: null, outil: 'cadre', trace: [] };

// ---------- utilitaires ----------
const $ = (s, r = document) => r.querySelector(s);

function h(tag, attrs = {}, ...enfants) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'selected' || k === 'disabled') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const e of enfants.flat(Infinity)) {
    if (e == null || e === false) continue;
    el.append(e instanceof Node ? e : document.createTextNode(String(e)));
  }
  return el;
}

function toast(msg, erreur = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'visible' + (erreur ? ' erreur' : '');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.className = ''), erreur ? 6000 : 2200);
}

async function api(methode, url, corps, brut = false) {
  const opts = { method: methode, headers: {} };
  if (corps !== undefined) {
    opts.body = brut ? corps : JSON.stringify(corps);
    if (!brut) opts.headers['Content-Type'] = 'application/json';
  }
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || `Erreur ${r.status}`);
  return j;
}

const nouvelId = (p) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const maintenant = () => new Date().toISOString();
const dateCourte = (d) => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');

async function sauver(coll, obj, rendreApres = true) {
  obj.modifie_par = E.auteur;
  obj.modifie_le = maintenant();
  try {
    await api('PUT', `/api/${coll}/${obj.id}`, obj);
  } catch (e) {
    toast(e.message, true);
    throw e;
  }
  const l = E[coll];
  const i = l.findIndex((o) => o.id === obj.id);
  if (i < 0) l.push(obj); else l[i] = obj;
  if (rendreApres) { rendre(); rafraichirGit(); }
}

async function supprimer(coll, id) {
  await api('DELETE', `/api/${coll}/${id}`);
  E[coll] = E[coll].filter((o) => o.id !== id);
}

function traduireGrec(input) {
  input.addEventListener('input', () => {
    const pos = input.selectionStart;
    input.value = [...input.value].map((c) => TRANSLIT[c.toLowerCase()] || c.toUpperCase()).join('');
    input.setSelectionRange(pos, pos);
  });
  return input;
}

// ---------- données dérivées ----------
const signe = (id) => E.signes.find((s) => s.id === id);
const image = (id) => E.images.find((i) => i.id === id);
// Une lacune automatique supprimée est gardée, masquée (ignoree), pour qu'elle ne soit pas recréée.
const visibles = () => E.signes.filter((s) => !s.ignoree);
const rangees = () => [...new Set([1, 2, 3, 4, ...visibles().map((s) => s.rangee)])].sort((a, b) => a - b);
const signesDe = (r) => visibles().filter((s) => s.rangee === r).sort((a, b) => a.ordre - b.ordre);
const ignoreesDe = (r) => E.signes.filter((s) => s.ignoree && s.rangee === r);
const retenue = (s) => (s.alternatives || []).find((a) => !a.ecartee);

// Avis sur un candidat : probable, possible ou exclu. Les probables passent en tête.
const AVIS = { probable: 'probable', possible: 'possible', exclue: 'exclu' };
const RANG_AVIS = { probable: 0, possible: 1, exclue: 2 };
const avisDe = (a) => (a.ecartee ? 'exclue' : a.avis === 'probable' ? 'probable' : 'possible');

function ranger(s) {
  s.alternatives = s.alternatives
    .map((a, i) => [a, i])
    .sort((x, y) => RANG_AVIS[avisDe(x[0])] - RANG_AVIS[avisDe(y[0])] || x[1] - y[1])
    .map((x) => x[0]);
}

function fixerAvis(a, avis, raison) {
  a.avis = avis;
  a.ecartee = avis === 'exclue';
  if (a.ecartee) {
    a.raison = raison ?? a.raison ?? '';
    a.ecartee_par = E.auteur;
    a.ecartee_le = maintenant();
  }
}

// Lit une saisie de candidats : chaque lettre est un candidat (« ΝΗ » = Ν, Η), sauf entre
// parenthèses, où les lettres forment un seul candidat (« Ν(ΛΙ) » = Ν, ΛΙ : le signe vaut alors
// une lettre ou deux).
function lireCandidats(texte) {
  const res = [];
  let groupe = null;
  for (const c of (texte || '').normalize('NFC')) {
    if (c === '(') groupe = '';
    else if (c === ')') { if (groupe) res.push(groupe); groupe = null; }
    else if (/\p{L}/u.test(c)) { if (groupe !== null) groupe += c; else res.push(c); }
  }
  if (groupe) res.push(groupe);
  return [...new Set(res)];
}
// Forme de saisie d'un candidat (inverse de lireCandidats).
const saisieCandidat = (l) => ([...l].filter((c) => /\p{L}/u.test(c)).length > 1 ? `(${l})` : l);
// Nombre de lettres que représente un candidat.
const nbLettres = (l) => Math.max(1, [...(l || '')].filter((c) => /\p{L}/u.test(c)).length);

// Ajoute une ou plusieurs lettres (« ΝΗΜ », « Ν, Η », « Ν(ΛΙ) ») avec un même avis ; une lettre déjà
// proposée change d'avis et garde ses arguments.
function ajouterCandidats(s, texte, avis, argument = '') {
  s.alternatives ||= [];
  const lettres = lireCandidats(texte);
  for (const lettre of lettres) {
    let a = s.alternatives.find((x) => x.lettre === lettre);
    if (!a) {
      a = { lettre, argument: '', auteur: E.auteur, date: maintenant(), ecartee: false, raison: '' };
      s.alternatives.push(a);
    }
    if (avis === 'exclue') fixerAvis(a, 'exclue', argument || a.raison);
    else {
      fixerAvis(a, avis);
      if (argument && !(a.argument || '').includes(argument)) a.argument = [a.argument, argument].filter(Boolean).join(' ');
    }
  }
  ranger(s);
  return lettres.length;
}
const preuvesDe = (sid) => E.preuves.filter((p) => p.signe === sid).sort((a, b) => (b.qualite || 0) - (a.qualite || 0));

function lacuneTexte(s) {
  const l = s.lacune || {};
  const min = l.min ?? '', max = l.max ?? '';
  if (min === '' && max === '') return '[ – – – ]';
  if (min === max || max === '') return `[ c. ${min} ]`;
  if (min === '') return `[ c. ≤${max} ]`;
  return `[ c. ${min}–${max} ]`;
}

function leyde(s) {
  if (s.type === 'lacune') return lacuneTexte(s);
  if (s.statut === 'trace') return '.';
  const a = retenue(s);
  if (!a) return '?';
  return s.statut === 'pointee' ? [...a.lettre].map((c) => c + POINT).join('') : a.lettre;
}

function nomSigne(s) {
  if (!s) return '—';
  return `R${s.rangee}` + (s.etiquette ? ` · ${s.etiquette}` : '') + (s.type === 'lacune' ? ' (lacune)' : ` ${leyde(s)}`);
}

function largeurMoyenne() {
  const v = E.signes.filter((s) => s.type !== 'lacune' && +s.mesures?.largeur_mm > 0).map((s) => +s.mesures.largeur_mm / nbLettres(retenue(s)?.lettre));
  return v.length ? { moyenne: v.reduce((a, b) => a + b) / v.length, n: v.length } : null;
}

// Position comptée depuis la fin de ligne (connue) : 1 = dernière lettre.
// Les lacunes à droite ajoutent leur fourchette ; une lacune non estimée rend le maximum inconnu.
function positionFin(s) {
  const l = signesDe(s.rangee);
  const i = l.findIndex((x) => x.id === s.id);
  let min = 0, max = 0;
  for (const x of l.slice(i + 1)) {
    if (x.type === 'lacune') {
      min += x.lacune?.min ?? 0;
      max = x.lacune?.max == null || max === null ? null : max + x.lacune.max;
    } else { const e = etendue(x); min += e.min; if (max !== null) max += e.max; if (fusionPossible(x)) min -= 1; }
  }
  // Si ce signe ne fait qu'un avec son voisin de droite, il occupe la même place que lui.
  if (s.type !== 'lacune' && fusionPossible(s)) min -= 1;
  if (s.type === 'lacune') return { min: min + 1, max: max === null ? null : max + (s.lacune?.max ?? 1) };
  return { min: min + 1, max: max === null ? null : max + etendue(s).max };
}

// Nombre de lettres que peut représenter un signe, d'après ses candidats non exclus.
function etendue(s) {
  const n = (s.alternatives || []).filter((a) => !a.ecartee).map((a) => nbLettres(a.lettre));
  return n.length ? { min: Math.min(...n), max: Math.max(...n) } : { min: 1, max: 1 };
}

// Signe immédiatement à droite, s'il s'agit d'un signe (pas d'une lacune).
function voisinDroit(s) {
  const l = signesDe(s.rangee);
  const v = l[l.findIndex((x) => x.id === s.id) + 1];
  return v && v.type !== 'lacune' ? v : null;
}
// Ce signe et celui de droite pourraient ne former qu'une seule lettre.
const fusionPossible = (s) => !!(s.fusion && voisinDroit(s));

function positionTexte(s) {
  const { min, max } = positionFin(s);
  if (max === min) return `fin −${min}`;
  return `fin −${min} à ${max === null ? '?' : `−${max}`}`;
}

const ordreDebut = (r) => { const l = signesDe(r); return l.length ? l[0].ordre - 1 : 1; };

function ordreApres(r, s) {
  const l = signesDe(r);
  if (!s) return l.length ? l[l.length - 1].ordre + 1 : 1;
  const i = l.findIndex((x) => x.id === s.id);
  return l[i + 1] ? (s.ordre + l[i + 1].ordre) / 2 : s.ordre + 1;
}

function ordreAvant(r, s) {
  const l = signesDe(r);
  const i = l.findIndex((x) => x.id === s.id);
  return i > 0 ? (l[i - 1].ordre + s.ordre) / 2 : s.ordre - 1;
}

function nouveauSigne(rangee, ordre, type = 'signe') {
  const s = { id: nouvelId('s'), type, rangee, ordre, cree_par: E.auteur, cree_le: maintenant() };
  if (type === 'lacune') s.lacune = { min: null, max: null, largeur_mm: null, note: '' };
  else Object.assign(s, { etiquette: '', statut: 'pointee', alternatives: [], mesures: { hauteur_mm: null, largeur_mm: null }, notes: '' });
  return s;
}

// ---------- vignettes (découpes) ----------
const cacheImages = new Map();
function chargerImage(url) {
  if (!cacheImages.has(url)) {
    cacheImages.set(url, new Promise((ok, ko) => {
      const im = new Image();
      im.onload = () => ok(im);
      im.onerror = ko;
      im.src = url;
    }));
  }
  return cacheImages.get(url);
}

function vignette(p, maxL = 170, maxH = 130) {
  const c = h('canvas', { class: 'vignette', width: maxL, height: maxH });
  const img = image(p.image);
  if (!img) return c;
  chargerImage('/' + img.fichier).then((im) => {
    const marge = 0.25;
    let { x, y, l, h: hh } = p.cadre;
    const sx = Math.max(0, (x - l * marge) * im.naturalWidth);
    const sy = Math.max(0, (y - hh * marge) * im.naturalHeight);
    const sw = Math.min(im.naturalWidth - sx, l * (1 + 2 * marge) * im.naturalWidth);
    const sh = Math.min(im.naturalHeight - sy, hh * (1 + 2 * marge) * im.naturalHeight);
    const k = Math.min(maxL / sw, maxH / sh);
    c.width = Math.round(sw * k);
    c.height = Math.round(sh * k);
    const ctx = c.getContext('2d');
    ctx.drawImage(im, sx, sy, sw, sh, 0, 0, c.width, c.height);
    ctx.strokeStyle = p.sens === 'contre' ? '#b3261e' : p.sens === 'pour' ? '#2e7d32' : '#1d5fa8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect((x * im.naturalWidth - sx) * k, (y * im.naturalHeight - sy) * k, l * im.naturalWidth * k, hh * im.naturalHeight * k);
  }).catch(() => {});
  return c;
}

// ---------- rendu général ----------
function rendre() {
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('actif', a.dataset.vue === ui.vue));
  const app = $('#app');
  const defilement = $('.panneau')?.scrollTop;
  const def = $('.cadre-defilant');
  const vue = def ? [def.scrollLeft, def.scrollTop] : null;
  app.replaceChildren();
  if (ui.vue === 'transcription') app.append(h('div', { class: 'disposition deux' }, vueTranscription(), panneau()));
  else if (ui.vue === 'images') app.append(h('div', { class: 'disposition trois' }, listeImages(), vueImage(), panneau()));
  else if (ui.vue === 'edition') app.append(vueEdition(contexte()));
  else if (ui.vue === 'opus') app.append(vueOpus(contexte()));
  else app.append(vueGit());
  if (defilement && $('.panneau')) $('.panneau').scrollTop = defilement;
  if (vue && $('.cadre-defilant')) [$('.cadre-defilant').scrollLeft, $('.cadre-defilant').scrollTop] = vue;
}

function selectionner(sid, preuve = null) {
  if (ui.signe !== sid) ui.historique = null;
  ui.signe = sid;
  ui.preuve = preuve;
  rendre();
}

// ---------- vue transcription ----------
function vueTranscription() {
  const lm = largeurMoyenne();
  return h('section', { class: 'transcription' },
    h('div', { class: 'texte-leyde' },
      h('h2', {}, 'Texte (conventions de Leyde)'),
      rangees().map((r) => h('div', { class: 'ligne-leyde' },
        h('span', { class: 'num' }, `R?${r}`),
        h('span', { class: 'grec' }, signesDe(r).map((s) => leyde(s)).join('') || '—'))),
      h('p', { class: 'aide' },
        'Les rangées sont alignées sur la fin de ligne, connue : les positions se comptent depuis la droite (fin −1 = dernière lettre). Deux signes consécutifs sans lacune entre eux sont réputés contigus ; mettez une lacune avant la fin de ligne s\'il en manque. ',
        lm ? `Largeur moyenne mesurée d'une lettre : ${lm.moyenne.toFixed(2)} mm (${lm.n} signes).` : 'Aucune largeur de lettre mesurée pour l\'instant.')),
    rangees().map((r) => h('div', { class: 'rangee' },
      h('div', { class: 'rangee-titre' }, `Rangée ${r}`, restitutionRangee(r),
        ignoreesDe(r).length ? h('button', { class: 'lien', title: 'Laisser de nouveau le calcul estimer les lacunes de cette rangée', onclick: () => retablirLacunes(r) },
          ` · rétablir ${ignoreesDe(r).length} lacune(s) automatique(s) supprimée(s)`) : null),
      h('div', { class: 'tuiles' },
        h('div', { class: 'ajouts', title: 'Ajouter à gauche des signes déjà placés' },
          h('button', { onclick: () => creerEtSelectionner(nouveauSigne(r, ordreDebut(r))) }, '+ signe ←'),
          h('button', { onclick: () => creerEtSelectionner(nouveauSigne(r, ordreDebut(r), 'lacune')) }, '+ lacune ←')),
        signesDe(r).map((s) => [tuile(s), fusionPossible(s)
          ? h('button', { class: 'lien-fusion', title: `${nomSigne(s)} et ${nomSigne(voisinDroit(s))} pourraient ne former qu'une seule lettre${s.fusion.lettres ? ` (${s.fusion.lettres})` : ''}`, onclick: () => selectionner(s.id) },
            h('span', {}, '⁀'), h('small', { class: 'grec' }, s.fusion.lettres || '1 ?'))
          : null]),
        h('div', { class: 'fin-ligne', title: 'Fin de ligne (connue)' })))),
    h('div', { class: 'ajouts' },
      h('button', { onclick: () => creerEtSelectionner(nouveauSigne(Math.max(...rangees()) + 1, 1)) }, '+ rangée')));
}

async function creerEtSelectionner(s) {
  ui.signe = s.id;
  ui.historique = null;
  await sauver('signes', s);
}

function tuile(s) {
  const ps = preuvesDe(s.id);
  const pour = ps.filter((p) => p.sens === 'pour').length;
  const contre = ps.filter((p) => p.sens === 'contre').length;
  const choisi = ui.signe === s.id ? ' choisi' : '';
  if (s.type === 'lacune') {
    return h('button', { class: 'tuile lacune' + (s.auto ? ' auto' : '') + choisi, title: s.auto ? 'Lacune estimée automatiquement' : null, onclick: () => selectionner(s.id) },
      h('span', { class: 'glyphe' }, lacuneTexte(s)),
      s.lacune?.largeur_mm ? h('span', { class: 'sous' }, `${s.lacune.largeur_mm} mm`) : null,
      h('span', { class: 'position' }, `occupe ${positionTexte(s)}`));
  }
  const alts = (s.alternatives || []).filter((a) => !a.ecartee);
  const exclus = (s.alternatives || []).filter((a) => a.ecartee).map((a) => a.lettre);
  const montrer = alts.length > 1 || (s.statut === 'trace' && alts.length);
  return h('button', { class: `tuile statut-${s.statut}${choisi}`, onclick: () => selectionner(s.id) },
    h('span', { class: 'etiq' }, s.etiquette || ''),
    h('span', { class: 'glyphe grec' }, leyde(s)),
    h('span', { class: 'sous grec' },
      montrer ? alts.map((a, i) => [i ? ' / ' : '', h('span', { class: `cand-${avisDe(a)}` }, a.lettre)]) : (exclus.length ? '' : '\u00a0'),
      exclus.length ? h('span', { class: 'exclus', title: 'Exclus' }, `${montrer ? ' ' : ''}≠${exclus.join('')}`) : null),
    h('span', { class: 'position' }, positionTexte(s)),
    etendue(s).max > 1 ? h('span', { class: 'position double', title: 'Ce signe peut représenter plusieurs lettres' }, etendue(s).min === etendue(s).max ? `${etendue(s).max} lettres` : `${etendue(s).min} ou ${etendue(s).max} lettres`) : null,
    s.fin_mm != null ? h('span', { class: 'position', title: s.fin_provisoire ? 'Échelle provisoire' : null }, `${s.fin_provisoire ? '≈ ' : ''}${fr(s.fin_mm)} mm`) : null,
    h('span', { class: 'compte' },
      pour ? h('span', { class: 'pour' }, `+${pour}`) : null,
      contre ? h('span', { class: 'contre' }, `−${contre}`) : null,
      !ps.length ? h('span', { class: 'vide' }, 'aucune preuve') : null));
}

// ---------- panneau de détail d'un signe ----------
function champ(etiquette, el, aide) {
  return h('label', { class: 'champ' }, h('span', {}, etiquette), el, aide ? h('small', {}, aide) : null);
}

function nombre(v) {
  if (v === '' || v == null) return null;
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function panneau() {
  const s = signe(ui.signe);
  if (!s) {
    return h('aside', { class: 'panneau vide' },
      h('p', {}, 'Choisissez un signe dans la transcription, ou dessinez un cadre sur une image.'));
  }
  const maj = (f) => async () => { f(); if (s.auto) s.auto = false; await sauver('signes', s); };
  const r = s.rangee;
  return h('aside', { class: 'panneau' },
    h('div', { class: 'panneau-titre' },
      h('h2', {}, s.type === 'lacune' ? `Lacune${s.auto ? ' automatique' : ''} · rangée ${r}` : `Signe · rangée ${r}`, h('small', { class: 'meta' }, ` · ${positionTexte(s)}${s.fin_mm != null ? ` · ${fr(s.fin_mm)} mm de la fin` : ''}`)),
      h('button', { class: 'fermer', title: 'Fermer', onclick: () => selectionner(null) }, '×')),
    h('div', { class: 'deplacement' },
      h('span', {}, 'Insérer avant :'),
      h('button', { onclick: () => creerEtSelectionner(nouveauSigne(r, ordreAvant(r, s))) }, 'signe'),
      h('button', { onclick: () => creerEtSelectionner(nouveauSigne(r, ordreAvant(r, s), 'lacune')) }, 'lacune'),
      h('span', {}, 'après :'),
      h('button', { onclick: () => creerEtSelectionner(nouveauSigne(r, ordreApres(r, s))) }, 'signe'),
      h('button', { onclick: () => creerEtSelectionner(nouveauSigne(r, ordreApres(r, s), 'lacune')) }, 'lacune')),
    h('div', { class: 'deplacement' },
      h('span', {}, 'Déplacer :'),
      h('button', { title: 'Vers la gauche', onclick: () => deplacer(s, -1) }, '←'),
      h('button', { title: 'Vers la droite', onclick: () => deplacer(s, 1) }, '→'),
      champ('Rangée', h('input', { type: 'number', min: 1, value: s.rangee, class: 'court',
        onchange: async (e) => { const n = parseInt(e.target.value, 10); if (n >= 1) { s.rangee = n; s.ordre = ordreApres(n); await sauver('signes', s); } } }))),
    s.type === 'lacune' ? panneauLacune(s, maj) : panneauSigne(s, maj),
    h('section', {},
      h('h3', {}, 'Historique Git'),
      ui.historique ? historique(s) : h('button', { onclick: () => chargerHistorique(s) }, 'Afficher les versions enregistrées')),
    h('div', { class: 'danger' },
      h('button', { onclick: () => supprimerSigne(s) }, s.type === 'lacune' ? 'Supprimer la lacune' : 'Supprimer le signe et ses preuves')));
}

async function deplacer(s, sens) {
  const l = signesDe(s.rangee);
  const i = l.findIndex((x) => x.id === s.id);
  const j = i + sens;
  if (j < 0 || j >= l.length) return;
  const voisin = l[j];
  [s.ordre, voisin.ordre] = [voisin.ordre, s.ordre];
  await sauver('signes', voisin);
  await sauver('signes', s);
}

async function supprimerSigne(s) {
  if (s.type === 'lacune' && s.auto) {
    // Gardée masquée : sinon le calcul la recréerait aussitôt.
    Object.assign(s, { auto: false, ignoree: true });
    ui.signe = null;
    await sauver('signes', s, false);
    await recalculerTout(true);
    return toast('Lacune automatique supprimée (rétablissable depuis le titre de la rangée).');
  }
  const ps = preuvesDe(s.id);
  if (!confirm(`Supprimer ${nomSigne(s)}${ps.length ? ` et ses ${ps.length} preuve(s)` : ''} ? (Récupérable dans Git tant que rien n'est enregistré, ou via l'historique.)`)) return;
  for (const p of ps) await supprimer('preuves', p.id);
  await supprimer('signes', s.id);
  ui.signe = null;
  await recalculerTout(true);
}

async function retablirLacunes(r) {
  for (const s of ignoreesDe(r)) await supprimer('signes', s.id);
  await recalculerTout(true);
}

function panneauLacune(s, maj) {
  const l = s.lacune || (s.lacune = {});
  const lm = largeurMoyenne();
  const suggestion = lm && l.largeur_mm ? l.largeur_mm / lm.moyenne : null;
  const im = s.zone ? image(s.zone.image) : null;
  return h('section', {},
    s.zone ? h('p', { class: 'aide' }, `Marquée sur « ${im?.titre || im?.fichier || 'image'} » : position et largeur suivent le cadre, la ligne et l'échelle. `,
      im && ui.vue !== 'images' ? h('button', { class: 'lien', onclick: () => { location.hash = `#/images/${im.id}`; } }, 'voir sur l\'image') : null) : null,
    h('div', { class: 'grille2' },
      champ('Lettres min.', h('input', { type: 'number', min: 0, value: l.min ?? '', onchange: (e) => maj(() => (l.min = nombre(e.target.value)))() })),
      champ('Lettres max.', h('input', { type: 'number', min: 0, value: l.max ?? '', onchange: (e) => maj(() => (l.max = nombre(e.target.value)))() })),
      champ('Largeur (mm)', h('input', { type: 'text', inputmode: 'decimal', value: l.largeur_mm ?? '', onchange: (e) => maj(() => (l.largeur_mm = nombre(e.target.value)))() }))),
    suggestion ? h('p', { class: 'aide' },
      `${l.largeur_mm} mm ÷ ${lm.moyenne.toFixed(2)} mm (largeur moyenne, ${lm.n} signes) ≈ ${suggestion.toFixed(1)} lettres. `,
      h('button', { onclick: maj(() => { l.min = Math.max(0, Math.floor(suggestion * 0.8)); l.max = Math.ceil(suggestion * 1.2); }) }, 'Appliquer ±20 %')) : null,
    champ('Justification', h('textarea', { rows: 3, value: l.note || '', onchange: (e) => maj(() => (l.note = e.target.value))() })));
}

function panneauSigne(s, maj) {
  s.alternatives ||= [];
  s.mesures ||= {};
  const nouvelle = traduireGrec(h('input', { class: 'grec saisie-lettre saisie-multiple', placeholder: 'Ν(ΛΙ)', maxlength: 24, autocomplete: 'off' }));
  const argument = h('textarea', { rows: 2, placeholder: 'Pourquoi ? (traits visibles ou absents, images, comparaison avec d\'autres signes) — pour une exclusion : le motif' });
  const ajouter = (avis) => async () => {
    if (!ajouterCandidats(s, nouvelle.value, avis, argument.value.trim())) return toast('Indiquez au moins une lettre.', true);
    await sauver('signes', s);
  };
  return [
    h('section', {},
      h('div', { class: 'grille2' },
        champ('Étiquette', h('input', { value: s.etiquette || '', placeholder: 'ex. a', onchange: (e) => maj(() => (s.etiquette = e.target.value.trim()))() })),
        champ('Statut (Leyde)', h('select', { onchange: (e) => maj(() => (s.statut = e.target.value))() },
          Object.entries(STATUTS).map(([k, v]) => h('option', { value: k, selected: s.statut === k }, v))))),
      h('p', { class: 'leyde-grand grec' }, leyde(s))),
    h('section', {},
      h('h3', {}, 'Candidats'),
      h('p', { class: 'aide' }, s.statut === 'trace'
        ? 'Trace illisible : aucune lecture n\'est retenue, mais on peut proposer des candidats probables ou possibles et en exclure d\'autres.'
        : 'Les probables passent avant les possibles ; le premier candidat non exclu est la lecture retenue. Classez avec ↑ ↓.'),
      s.alternatives.length ? h('ol', { class: 'alternatives' }, s.alternatives.map((a, i) => alternative(s, a, i))) : h('p', { class: 'aide' }, 'Aucune lecture proposée.'),
      h('div', { class: 'ajout-alt' },
        h('div', { class: 'palette' }, [...PALETTE].map((c) => h('button', { type: 'button', class: 'grec', onclick: () => { nouvelle.value += c; nouvelle.focus(); } }, c))),
        h('div', { class: 'ligne' }, nouvelle,
          h('button', { type: 'button', title: 'Regroupe les lettres saisies en un seul candidat de plusieurs lettres (ce signe pourrait en être deux)', onclick: () => {
            const l = [...nouvelle.value].filter((c) => /\p{L}/u.test(c)).join('');
            nouvelle.value = l ? `(${l})` : '(';
            nouvelle.focus();
          } }, '( ) deux lettres'),
          h('small', {}, 'Une lettre par candidat ; entre parenthèses, un candidat de deux lettres : Ν(ΛΙ) = Ν ou ΛΙ. Saisie latine convertie (q = Θ, c = Ξ, y = Ψ, w = Ω, j = Ϲ)')),
        argument,
        h('div', { class: 'boutons-avis' },
          h('button', { class: 'primaire', onclick: ajouter('probable') }, 'Probable'),
          h('button', { onclick: ajouter('possible') }, 'Possible'),
          h('button', { class: 'exclure', onclick: ajouter('exclue') }, 'Exclure')))),
    sectionFusion(s),
    h('section', {},
      h('h3', {}, 'Mesures et notes'),
      h('div', { class: 'grille2' },
        champ('Hauteur (mm)', h('input', { inputmode: 'decimal', value: s.mesures.hauteur_mm ?? '', onchange: (e) => maj(() => (s.mesures.hauteur_mm = nombre(e.target.value)))() })),
        champ('Largeur (mm)', h('input', { inputmode: 'decimal', value: s.mesures.largeur_mm ?? '', onchange: (e) => maj(() => (s.mesures.largeur_mm = nombre(e.target.value)))() }))),
      champ('Notes', h('textarea', { rows: 3, value: s.notes || '', onchange: (e) => maj(() => (s.notes = e.target.value))() }))),
    galerie(s),
  ];
}

// Ce signe et son voisin de droite : deux lettres, ou peut-être une seule.
function sectionFusion(s) {
  const v = voisinDroit(s);
  if (!v) return s.fusion ? h('section', {}, h('h3', {}, 'Une seule lettre avec le signe de droite ?'),
    h('p', { class: 'aide' }, 'Ce signe n\'a plus de signe directement à sa droite : l\'hypothèse est sans effet. ',
      h('button', { class: 'lien', onclick: async () => { delete s.fusion; await sauver('signes', s); } }, 'la retirer'))) : null;
  const f = s.fusion;
  const lettres = traduireGrec(h('input', { class: 'grec', value: f?.lettres || '', placeholder: 'ΜΝ', maxlength: 12, autocomplete: 'off',
    onchange: async (e) => { f.lettres = [...e.target.value].filter((c) => /\p{L}/u.test(c)).join(''); await sauver('signes', s); } }));
  return h('section', {},
    h('h3', {}, 'Une seule lettre avec le signe de droite ?'),
    h('label', { class: 'case' },
      h('input', { type: 'checkbox', checked: !!f, onchange: async (e) => {
        if (e.target.checked) s.fusion = { lettres: '', note: '', auteur: E.auteur, date: maintenant() };
        else delete s.fusion;
        await sauver('signes', s);
      } }),
      ' Ce signe et ', h('button', { class: 'lien', onclick: () => selectionner(v.id) }, h('span', { class: 'grec' }, nomSigne(v))),
      ' pourraient ne former qu\'une seule lettre'),
    f ? [
      h('p', { class: 'aide' }, 'Les positions à gauche deviennent des fourchettes (une lettre de moins au plus). Chaque signe garde ses propres candidats pour la lecture en deux lettres.'),
      champ('Lettre(s) possibles si un seul signe', lettres, 'ex. ΜΝ = Μ ou Ν'),
      champ('Argument', h('textarea', { rows: 2, value: f.note || '', placeholder: 'Pourquoi un seul signe ? (espacement, traits continus…)',
        onchange: async (e) => { f.note = e.target.value; await sauver('signes', s); } })),
    ] : null);
}

function alternative(s, a, i) {
  const n = s.alternatives.length;
  const echanger = async (j) => {
    [s.alternatives[i], s.alternatives[j]] = [s.alternatives[j], s.alternatives[i]];
    await sauver('signes', s);
  };
  const ps = preuvesDe(s.id).filter((p) => p.lettre === a.lettre);
  const choixAvis = h('select', { class: 'choix-avis', title: 'Avis', onchange: async (e) => {
    const v = e.target.value;
    let raison;
    if (v === 'exclue') { raison = prompt(`Pourquoi exclure ${a.lettre} ?`, a.raison || ''); if (raison === null) { e.target.value = avisDe(a); return; } }
    fixerAvis(a, v, raison);
    ranger(s);
    await sauver('signes', s);
  } }, Object.entries(AVIS).map(([k, v]) => h('option', { value: k, selected: avisDe(a) === k }, v)));
  return h('li', { class: `avis-${avisDe(a)}${a === retenue(s) && s.statut !== 'trace' ? ' retenue' : ''}${a.ecartee ? ' ecartee' : ''}` },
    h('div', { class: 'alt-tete' },
      h('span', { class: 'grec lettre' }, a.lettre),
      h('span', { class: 'meta' }, `${a.auteur || '?'} · ${dateCourte(a.date)}`,
        ps.length ? ` · preuves : ${ps.filter((p) => p.sens === 'pour').length} pour, ${ps.filter((p) => p.sens === 'contre').length} contre` : ''),
      h('span', { class: 'outils' },
        h('button', { disabled: i === 0, title: 'Monter', onclick: () => echanger(i - 1) }, '↑'),
        h('button', { disabled: i === n - 1, title: 'Descendre', onclick: () => echanger(i + 1) }, '↓'),
        choixAvis,
        h('button', { title: 'Retirer ce candidat', onclick: async () => {
          if (!confirm(`Retirer complètement ${a.lettre} (sans l'exclure) ?`)) return;
          s.alternatives.splice(i, 1);
          await sauver('signes', s);
        } }, '×'))),
    h('textarea', { rows: 2, value: a.argument || '', placeholder: 'Argument', onchange: async (e) => { a.argument = e.target.value; await sauver('signes', s); } }),
    a.ecartee ? h('p', { class: 'raison' }, `Exclu${a.ecartee_par ? ` par ${a.ecartee_par}` : ''} : `,
      h('input', { class: 'raison-saisie', value: a.raison || '', placeholder: 'motif de l\'exclusion', onchange: async (e) => { a.raison = e.target.value; await sauver('signes', s); } })) : null);
}

function galerie(s) {
  const ps = preuvesDe(s.id);
  return h('section', {},
    h('h3', {}, `Preuves sur les images (${ps.length})`),
    ps.length ? null : h('p', { class: 'aide' }, 'Dessinez un cadre autour de ce signe dans « Images et preuves ».'),
    h('div', { class: 'galerie' }, ps.map((p) => {
      const img = image(p.image);
      return h('figure', { class: `preuve sens-${p.sens}${ui.preuve === p.id ? ' choisie' : ''}` },
        h('a', { href: `#/images/${p.image}`, title: 'Voir sur l\'image', onclick: () => { ui.preuve = p.id; } }, vignette(p)),
        h('figcaption', {},
          h('strong', {}, `${SENS[p.sens]}${p.lettre ? ' ' : ''}`, p.lettre ? h('span', { class: 'grec' }, p.lettre) : null),
          ` · qualité ${'★'.repeat(p.qualite || 0)}${'☆'.repeat(5 - (p.qualite || 0))}`,
          h('br'), h('span', { class: 'meta' }, img ? img.titre || img.fichier : 'image supprimée'),
          (() => { const g = geometriePreuve(E, p); return g ? [h('br'), h('span', { class: 'meta' }, `R?${g.rangee} · ${fr(g.fin_mm)} mm de la fin`)] : null; })(),
          p.commentaire ? h('p', {}, p.commentaire) : null,
          h('span', { class: 'meta' }, `${p.auteur || '?'} · ${dateCourte(p.date)} `),
          h('button', { class: 'lien', onclick: () => editerPreuve(p) }, 'modifier')));
    })));
}

async function chargerHistorique(s) {
  try {
    ui.historique = { id: s.id, entrees: await api('GET', `/api/historique?collection=signes&id=${s.id}`), versions: {} };
    rendre();
  } catch (e) { toast(e.message, true); }
}

function historique(s) {
  const hst = ui.historique;
  if (hst.id !== s.id) return h('button', { onclick: () => chargerHistorique(s) }, 'Afficher les versions enregistrées');
  if (!hst.entrees.length) return h('p', { class: 'aide' }, 'Aucune version enregistrée dans Git pour ce signe.');
  return h('ol', { class: 'historique' }, hst.entrees.map((e) => {
    const v = hst.versions[e.commit];
    return h('li', {},
      h('button', { class: 'lien', onclick: async () => {
        hst.versions[e.commit] = v ? null : await api('GET', `/api/historique/version?collection=signes&id=${s.id}&commit=${e.commit}`);
        rendre();
      } }, `${dateCourte(e.date)} · ${e.auteur}`),
      h('span', { class: 'meta' }, ` — ${e.message}`),
      v ? h('div', { class: 'version' },
        v.type === 'lacune' ? lacuneTexte(v) : [
          h('span', { class: 'grec' }, leyde(v)), ` (${STATUTS[v.statut] || v.statut}) — `,
          (v.alternatives || []).map((a) => `${a.lettre} [${AVIS[avisDe(a)]}]`).join(', ') || 'aucun candidat']) : null);
  }));
}

// ---------- vue images ----------
function listeImages() {
  const fichier = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true, onchange: (e) => televerser(e.target.files) });
  return h('aside', { class: 'liste-images' },
    h('h2', {}, 'Images'),
    h('button', { class: 'primaire', onclick: () => fichier.click() }, 'Ajouter des images'), fichier,
    h('ul', {}, E.images.slice().sort((a, b) => (a.ajoutee_le || '').localeCompare(b.ajoutee_le || '')).map((im) => {
      const n = E.preuves.filter((p) => p.image === im.id).length;
      const nl = E.lignes.filter((l) => l.image === im.id).length;
      return h('li', { class: ui.image === im.id ? 'choisie' : '' },
        h('a', { href: `#/images/${im.id}` },
          h('img', { src: '/' + im.fichier, alt: '', loading: 'lazy' }),
          h('span', {}, im.titre || im.fichier, h('small', {}, `${nl} ligne(s) · ${n} cadre(s)${im.echelle ? '' : ' · sans échelle'}`))));
    })));
}

async function dimensionsFichier(f) {
  try {
    const b = await createImageBitmap(f);
    const d = [b.width, b.height];
    b.close();
    return d;
  } catch { return [null, null]; }
}

async function televerser(fichiers) {
  let derniere = null;
  for (const f of fichiers) {
    try {
      const [l, hh] = await dimensionsFichier(f);
      const r = await api('POST', `/api/televerser?nom=${encodeURIComponent(f.name)}`, f, true);
      const im = { id: nouvelId('i'), fichier: r.fichier, titre: f.name.replace(/\.[^.]+$/, ''), largeur_px: l, hauteur_px: hh, ajoutee_par: E.auteur, ajoutee_le: maintenant() };
      await sauver('images', im);
      derniere = im.id;
    } catch (e) { toast(`${f.name} : ${e.message}`, true); }
  }
  if (derniere) location.hash = `#/images/${derniere}`;
}

const CHAMPS_IMAGE = [
  ['titre', 'Titre'], ['volume', 'Volume'], ['resolution_um', 'Résolution (µm)'], ['site', 'Site'], ['surface', 'Surface'],
  ['encre_modele', 'Modèle d\'encre'], ['encre_parametres', 'Paramètres d\'encre', true], ['aplanissement', 'Aplanissement'],
  ['tifxyz', 'Chemin tifxyz'], ['notes', 'Notes', true],
];

const OUTILS = { cadre: 'Cadrer une lettre', lacune: 'Marquer une lacune', ligne: 'Tracer une ligne', echelle: 'Tracer l\'échelle' };
const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...enfants) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const e of enfants.flat()) if (e) el.append(e);
  return el;
}
const pointsSvg = (pts) => pts.map((p) => `${p.x},${p.y}`).join(' ');

// Rattache à une ligne les cadres qui n'en ont pas, ou qui sont hors de leur contour
// alors qu'un autre contour les contient (cadres explicitement « hors ligne » exclus).
function rattacherCadres() {
  const changes = [];
  for (const p of E.preuves) {
    if (p.ligne === false) continue;
    const im = image(p.image);
    const d = dims(im);
    if (!d) continue;
    const meilleure = ligneProche(E, im, p.cadre);
    if (!meilleure || meilleure.id === p.ligne) continue;
    const actuelle = E.lignes.find((l) => l.id === p.ligne);
    const c = { x: p.cadre.x + p.cadre.l / 2, y: p.cadre.y + p.cadre.h / 2 };
    const hors = (l) => positionSurLigne(l, c, d).dist > 0;
    if (!actuelle || (estFermee(actuelle.points, d) && hors(actuelle) && !hors(meilleure))) {
      p.ligne = meilleure.id;
      changes.push(p);
    }
  }
  return changes;
}

async function recalculerTout(forcer = false) {
  const rattaches = rattacherCadres();
  const { maj, suppr } = recalculer(E, E.auteur, maintenant());
  try {
    for (const p of rattaches) await sauver('preuves', p, false);
    for (const s of maj) await sauver('signes', s, false);
    for (const id of suppr) await supprimer('signes', id);
  } catch { /* erreur déjà signalée */ }
  if (forcer || rattaches.length || maj.length || suppr.length) rendre();
  rafraichirGit();
}

function aideOutil(im, lignes, k) {
  if (ui.outil === 'ligne') {
    return [
      'Cliquez autour de la rangée (un clic sur le premier point ferme le contour ; son bord droit est la fin de ligne), ',
      'ou le long du pied des lettres de gauche à droite (le dernier point est la fin de ligne). ',
      'Entrée ou double-clic : terminer · Retour arrière : effacer le dernier point · Échap : annuler.',
      ui.trace.length ? [' ', h('button', { onclick: terminerTrace }, `Terminer (${ui.trace.length} points)`), ' ', h('button', { onclick: () => { ui.trace = []; rendre(); } }, 'Annuler')] : null,
    ];
  }
  if (ui.outil === 'echelle') return 'Cliquez les deux extrémités de la barre d\'échelle (1 cm par défaut).';
  if (ui.outil === 'lacune') return [
    'Glissez sur l\'espace où des lettres sont perdues, d\'un bord à l\'autre de la lacune : le nombre de lettres est estimé d\'après sa largeur. Elle remplace les lacunes automatiques qu\'elle recouvre.',
    !lignes.length ? h('span', { class: 'alerte' }, ' Tracez d\'abord les lignes.') : null,
  ];
  return [
    'Glissez autour d\'une lettre ; cliquez sur un cadre pour ouvrir son signe.',
    !lignes.length ? h('span', { class: 'alerte' }, ' Tracez d\'abord les lignes.') : null,
    !k ? h('span', { class: 'alerte' }, ' Échelle provisoire (déduite de la hauteur des cadres) : tracez la barre de 1 cm pour des mesures fiables.') : null,
  ];
}

function vueImage() {
  const im = image(ui.image);
  if (!im) return h('section', { class: 'visionneuse vide' }, h('p', {}, E.images.length ? 'Choisissez une image.' : 'Ajoutez une première image d\'examen.'));
  const maj = (k) => async (e) => { im[k] = e.target.value; await sauver('images', im); };
  const k = pxParMm(im);
  const lignes = E.lignes.filter((l) => l.image === im.id).sort((a, b) => a.rangee - b.rangee);
  const cadres = E.preuves.filter((p) => p.image === im.id);
  const img = h('img', { src: '/' + im.fichier, alt: im.titre || '', draggable: 'false' });
  if (!dims(im)) {
    img.addEventListener('load', async () => {
      im.largeur_px = img.naturalWidth;
      im.hauteur_px = img.naturalHeight;
      await sauver('images', im, false);
      await recalculerTout(true);
    }, { once: true });
  }
  const trace = svg('polyline', { class: ui.outil === 'echelle' ? 'echelle-trait en-cours' : 'trace-en-cours', points: pointsSvg(ui.trace) });
  const calque = svg('svg', { class: 'calque', viewBox: '0 0 1 1', preserveAspectRatio: 'none' },
    lignes.map((l) => svg(estFermee(l.points, dims(im) || [1, 1]) ? 'polygon' : 'polyline', { class: `ligne-trait${estFermee(l.points, dims(im) || [1, 1]) ? ' ligne-zone' : ''}${ui.signe && signe(ui.signe)?.rangee === l.rangee ? ' active' : ''}`, points: pointsSvg(l.points) })),
    im.echelle ? svg('line', { class: 'echelle-trait', x1: im.echelle.x1, y1: im.echelle.y1, x2: im.echelle.x2, y2: im.echelle.y2 }) : null,
    trace);
  const zone = h('div', { class: `zone-image outil-${ui.outil}`, style: `width:${ui.zoom * 100}%` },
    img, calque,
    lignes.map((l) => {
      const fin = pointFin(l, dims(im) || [1, 1]);
      return h('button', { class: 'etiquette-ligne', style: `left:${fin.x * 100}%;top:${fin.y * 100}%`, title: 'Fin de ligne — cliquer pour modifier', onclick: () => editerLigne(l) }, `R?${l.rangee} ‖`);
    }),
    im.echelle ? h('span', { class: 'etiquette-echelle', style: `left:${(im.echelle.x1 + im.echelle.x2) * 50}%;top:${(im.echelle.y1 + im.echelle.y2) * 50}%` }, `${fr(im.echelle.mm)} mm`) : null,
    E.signes.filter((s) => s.zone?.image === im.id && !s.ignoree).map((s) => h('button', {
      class: `cadre zone-lacune${ui.signe === s.id ? ' choisi' : ''}`,
      style: `left:${s.zone.cadre.x * 100}%;top:${s.zone.cadre.y * 100}%;width:${s.zone.cadre.l * 100}%;height:${s.zone.cadre.h * 100}%`,
      title: `Lacune R${s.rangee} ${lacuneTexte(s)}`,
      onclick: () => (ui.outil === 'cadre' || ui.outil === 'lacune' ? selectionner(s.id) : null),
    }, h('span', {}, lacuneTexte(s)))),
    cadres.map((p) => {
      const s = signe(p.signe);
      return h('button', {
        class: `cadre sens-${p.sens}${ui.signe === p.signe ? ' du-signe' : ''}${ui.preuve === p.id ? ' choisi' : ''}${p.ligne ? '' : ' hors-ligne'}`,
        style: `left:${p.cadre.x * 100}%;top:${p.cadre.y * 100}%;width:${p.cadre.l * 100}%;height:${p.cadre.h * 100}%`,
        title: `${nomSigne(s)} — ${SENS[p.sens]} ${p.lettre || ''}${p.ligne ? '' : ' (hors ligne)'}`,
        onclick: () => (ui.outil === 'cadre' ? (ui.signe === p.signe && ui.preuve === p.id ? editerPreuve(p) : selectionner(p.signe, p.id)) : null),
      }, h('span', {}, p.lettre || (s ? leyde(s) : '?')));
    }));
  activerDessin(zone, im, trace);
  return h('section', { class: 'visionneuse' },
    h('details', { class: 'meta-image', open: !im.volume },
      h('summary', {}, h('strong', {}, im.titre || im.fichier), h('span', { class: 'meta' }, ` · ${[im.volume, im.resolution_um && `${im.resolution_um} µm`, im.site, im.surface, im.encre_modele].filter(Boolean).join(' · ') || 'métadonnées à compléter'}`)),
      h('div', { class: 'grille-meta' }, CHAMPS_IMAGE.map(([kk, lib, long]) => champ(lib,
        long ? h('textarea', { rows: 2, value: im[kk] || '', onchange: maj(kk) }) : h('input', { value: im[kk] || '', onchange: maj(kk) })))),
      h('p', { class: 'meta' }, `Fichier : ${im.fichier}${dims(im) ? ` (${im.largeur_px} × ${im.hauteur_px} px)` : ''} · ajoutée par ${im.ajoutee_par || '?'} le ${dateCourte(im.ajoutee_le)} `,
        h('button', { class: 'lien danger', onclick: () => supprimerImage(im) }, 'supprimer l\'image'))),
    h('div', { class: 'barre' },
      h('button', { onclick: () => { ui.zoom = Math.max(0.5, ui.zoom / 1.25); rendre(); } }, '−'),
      h('span', {}, `${Math.round(ui.zoom * 100)} %`),
      h('button', { onclick: () => { ui.zoom = Math.min(8, ui.zoom * 1.25); rendre(); } }, '+'),
      h('div', { class: 'outils' }, Object.entries(OUTILS).map(([o, lib]) => h('button', {
        class: ui.outil === o ? 'actif' : '',
        onclick: () => { ui.outil = o; ui.trace = []; rendre(); },
      }, lib))),
      h('span', { class: 'meta' }, (() => { const e = echelleImage(E, im); return e ? `Échelle${e.provisoire ? ' provisoire' : ''} : ${fr(e.k, 1)} px/mm` : 'Pas d\'échelle'; })())),
    h('p', { class: 'aide aide-outil' }, aideOutil(im, lignes, k)),
    h('div', { class: 'cadre-defilant' }, zone));
}

function activerDessin(zone, im, trace) {
  let depart = null, rect = null;
  const pos = (e) => {
    const b = zone.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) };
  };
  zone.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.cadre, .etiquette-ligne')) return;
    e.preventDefault();
    if (ui.outil !== 'cadre' && ui.outil !== 'lacune') {
      const p = pos(e);
      const b = zone.getBoundingClientRect();
      const der = ui.trace[ui.trace.length - 1];
      if (der && Math.hypot((p.x - der.x) * b.width, (p.y - der.y) * b.height) < 4) return; // double-clic
      const prem = ui.trace[0];
      if (ui.outil === 'ligne' && ui.trace.length >= 3 && Math.hypot((p.x - prem.x) * b.width, (p.y - prem.y) * b.height) < 10) {
        ui.trace.push({ ...prem }); // contour fermé
        terminerTrace();
        return;
      }
      ui.trace.push({ x: +p.x.toFixed(5), y: +p.y.toFixed(5) });
      trace.setAttribute('points', pointsSvg(ui.trace));
      if (ui.outil === 'echelle' && ui.trace.length === 2) terminerTrace();
      else if (ui.trace.length === 1) rendre();
      return;
    }
    try { zone.setPointerCapture(e.pointerId); } catch { /* pointeur synthétique */ }
    depart = pos(e);
    rect = h('div', { class: `cadre en-cours${ui.outil === 'lacune' ? ' zone-lacune' : ''}` });
    zone.append(rect);
  });
  zone.addEventListener('dblclick', () => { if (ui.outil === 'ligne') terminerTrace(); });
  zone.addEventListener('pointermove', (e) => {
    if (!depart) return;
    const p = pos(e);
    Object.assign(rect.style, {
      left: `${Math.min(p.x, depart.x) * 100}%`, top: `${Math.min(p.y, depart.y) * 100}%`,
      width: `${Math.abs(p.x - depart.x) * 100}%`, height: `${Math.abs(p.y - depart.y) * 100}%`,
    });
  });
  zone.addEventListener('pointerup', (e) => {
    if (!depart) return;
    const p = pos(e);
    const cadre = { x: Math.min(p.x, depart.x), y: Math.min(p.y, depart.y), l: Math.abs(p.x - depart.x), h: Math.abs(p.y - depart.y) };
    depart = null;
    if (cadre.l < 0.004 || cadre.h < 0.004) { rect.remove(); return; }
    for (const kk in cadre) cadre[kk] = +cadre[kk].toFixed(5);
    const lg = ligneProche(E, im, cadre);
    if (ui.outil === 'lacune') { rect.remove(); marquerLacune(im, cadre, lg); return; }
    editerPreuve({ id: nouvelId('p'), image: im.id, cadre, ligne: lg?.id || null, signe: null, sens: 'pour', lettre: '', qualite: 3, commentaire: '' }, true)
      .finally(() => rect.remove());
  });
}

// Crée une lacune positionnée d'après un cadre tracé sur une image.
async function marquerLacune(im, cadre, lg) {
  if (!lg) return toast('Cette lacune n\'est sur aucune ligne tracée : tracez d\'abord la ligne.', true);
  const geo = geometrieCadre(E, im.id, lg.id, cadre);
  if (!geo) return toast('Taille de l\'image inconnue : position non calculée.', true);
  const s = nouveauSigne(geo.rangee, -geo.fin_mm, 'lacune');
  s.zone = { image: im.id, ligne: lg.id, cadre };
  const pas = pasLettre(E);
  const larg = Math.round(geo.largeur_mm * 10) / 10;
  s.lacune.largeur_mm = larg;
  if (pas) {
    const n = geo.largeur_mm / pas;
    s.lacune.min = Math.max(1, Math.floor(n * 0.8));
    s.lacune.max = Math.max(s.lacune.min, Math.ceil(n * 1.2));
    s.lacune.note = `Marquée sur « ${im.titre || im.fichier} » : ${fr(larg)} mm ÷ pas moyen ${fr(pas, 2)} mm ≈ ${fr(n)} lettres${geo.provisoire ? ' (échelle provisoire)' : ''}.`;
  } else s.lacune.note = `Marquée sur « ${im.titre || im.fichier} » : ${fr(larg)} mm. Aucune largeur de lettre connue pour estimer le nombre de lettres.`;
  ui.signe = s.id; ui.preuve = null; ui.historique = null;
  await sauver('signes', s, false);
  await recalculerTout(true);
}

async function terminerTrace() {
  const im = image(ui.image);
  if (!im) return;
  const pts = ui.trace.slice();
  if (ui.outil === 'echelle') {
    if (pts.length < 2) return;
    const mm = nombre(prompt('Longueur de cette barre, en mm :', '10'));
    ui.trace = [];
    if (!(mm > 0)) { rendre(); return; }
    im.echelle = { x1: pts[0].x, y1: pts[0].y, x2: pts[1].x, y2: pts[1].y, mm };
    ui.outil = 'cadre';
    await sauver('images', im, false);
    await recalculerTout(true);
    return;
  }
  if (pts.length < 2) return toast('Une ligne demande au moins deux points.', true);
  if (!estFermee(pts, dims(im) || [1, 1]) && pts[0].x > pts[pts.length - 1].x) pts.reverse(); // la fin de ligne est à droite
  const lignes = E.lignes.filter((l) => l.image === im.id);
  const yMoy = (l) => l.reduce((a, p) => a + p.y, 0) / l.length;
  const y = yMoy(pts);
  const dessus = lignes.filter((l) => yMoy(l.points) < y).sort((a, b) => yMoy(b.points) - yMoy(a.points))[0];
  const dessous = lignes.filter((l) => yMoy(l.points) > y).sort((a, b) => yMoy(a.points) - yMoy(b.points))[0];
  const proposee = dessus ? dessus.rangee + 1 : dessous ? Math.max(1, dessous.rangee - 1) : 1;
  const r = parseInt(prompt('Numéro de rangée de cette ligne :', proposee), 10);
  if (!(r >= 1)) return;
  const ancienne = lignes.find((l) => l.rangee === r);
  if (ancienne && !confirm(`Cette image a déjà une ligne R?${r}. La remplacer ?`)) return;
  const lg = { id: nouvelId('l'), image: im.id, rangee: r, points: pts, auteur: E.auteur, date: maintenant() };
  if (ancienne) {
    await supprimer('lignes', ancienne.id);
    for (const p of E.preuves.filter((x) => x.ligne === ancienne.id)) p.ligne = null;
  }
  ui.trace = [];
  await sauver('lignes', lg, false);
  for (const p of E.preuves.filter((x) => x.image === im.id && !x.ligne)) {
    if (ligneProche(E, im, p.cadre)?.id === lg.id) { p.ligne = lg.id; await sauver('preuves', p, false); }
  }
  await recalculerTout(true);
}

function editerLigne(l) {
  const d = $('#dialogue');
  const n = E.preuves.filter((p) => p.ligne === l.id).length;
  const num = h('input', { type: 'number', min: 1, value: l.rangee });
  d.replaceChildren(h('form', { method: 'dialog', onsubmit: async (e) => {
    e.preventDefault();
    const r = parseInt(num.value, 10);
    if (!(r >= 1)) return toast('Numéro de rangée invalide.', true);
    l.rangee = r;
    d.close();
    await sauver('lignes', l, false);
    await recalculerTout(true);
  } },
    h('h2', {}, `Ligne R?${l.rangee}`),
    h('p', { class: 'aide' }, `${l.points.length} points · ${n} cadre(s) rattaché(s) · tracée par ${l.auteur || '?'} le ${dateCourte(l.date)}.`),
    champ('Numéro de rangée', num, 'Les signes cadrés sur cette ligne suivent ce numéro.'),
    h('div', { class: 'boutons' },
      h('button', { type: 'button', class: 'danger', onclick: async () => {
        if (!confirm('Supprimer cette ligne ? Ses cadres restent, mais ne sont plus positionnés.')) return;
        d.close();
        await supprimer('lignes', l.id);
        for (const p of E.preuves.filter((x) => x.ligne === l.id)) { p.ligne = null; await sauver('preuves', p, false); }
        await recalculerTout(true);
      } }, 'Supprimer la ligne'),
      h('button', { type: 'button', onclick: () => d.close() }, 'Annuler'),
      h('button', { class: 'primaire', type: 'submit' }, 'Enregistrer'))));
  d.onclose = null;
  d.showModal();
}

async function supprimerImage(im) {
  const ps = E.preuves.filter((p) => p.image === im.id);
  if (!confirm(`Retirer l'image « ${im.titre || im.fichier} »${ps.length ? ` et ses ${ps.length} cadre(s)` : ''} ? Le fichier reste dans images/.`)) return;
  for (const p of ps) await supprimer('preuves', p.id);
  for (const l of E.lignes.filter((x) => x.image === im.id)) await supprimer('lignes', l.id);
  await supprimer('images', im.id);
  location.hash = '#/images';
  await recalculerTout(true);
}

window.addEventListener('keydown', (e) => {
  if (ui.vue !== 'images' || ui.outil === 'cadre' || ui.outil === 'lacune' || $('#dialogue').open || e.target.closest?.('input, textarea, select')) return;
  if (e.key === 'Enter') { e.preventDefault(); terminerTrace(); }
  else if (e.key === 'Escape') { ui.trace = []; rendre(); }
  else if (e.key === 'Backspace') { e.preventDefault(); ui.trace.pop(); rendre(); }
});

// ---------- dialogue de cadre (preuve) ----------
function editerPreuve(p, nouvelle = false) {
  return new Promise((fini) => {
    const d = $('#dialogue');
    const im = image(p.image);
    const lignesIm = E.lignes.filter((l) => l.image === p.image).sort((a, b) => a.rangee - b.rangee);
    const choixLigne = h('select', {}, h('option', { value: '' }, '— hors ligne —'),
      lignesIm.map((l) => h('option', { value: l.id, selected: l.id === p.ligne }, `R?${l.rangee}`)));
    const choixSigne = h('select', { required: true });
    const info = h('small', {});
    const statut = h('select', {}, Object.entries(STATUTS).map(([kk, v]) => h('option', { value: kk }, v)));
    const lettre = traduireGrec(h('input', { class: 'grec saisie-lettre saisie-multiple', value: saisieCandidat(p.lettre || ''), maxlength: 24, list: 'lettres-signe', placeholder: 'Ν', autocomplete: 'off' }));
    const possibles = traduireGrec(h('input', { class: 'grec saisie-multiple', maxlength: 24, placeholder: 'ΗΜ', autocomplete: 'off' }));
    const exclus = traduireGrec(h('input', { class: 'grec saisie-multiple', maxlength: 24, placeholder: 'ΛΔ', autocomplete: 'off' }));
    const liste = h('datalist', { id: 'lettres-signe' });
    const sens = h('select', {}, Object.entries(SENS).map(([kk, v]) => h('option', { value: kk, selected: p.sens === kk }, v)));
    const qualite = h('input', { type: 'range', min: 0, max: 5, value: p.qualite ?? 3 });
    const comm = h('textarea', { rows: 2, value: p.commentaire || '', placeholder: 'Ce que montre ce cadre (traits, ligatures, ombres d\'encre…)' });

    const remplirSignes = (choisi) => {
      const lg = E.lignes.find((l) => l.id === choixLigne.value);
      choixSigne.replaceChildren(
        h('option', { value: '' }, '— choisir —'),
        ...rangees().map((r) => h('optgroup', { label: `Rangée ${r}` },
          signesDe(r).filter((s) => s.type !== 'lacune').map((s) => h('option', { value: s.id, selected: s.id === choisi },
            `${nomSigne(s)}${s.fin_mm != null ? ` · ${fr(s.fin_mm)} mm` : ''}`)),
          h('option', { value: `nouveau:${r}`, selected: choisi === `nouveau:${r}` },
            lg && lg.rangee === r ? `+ nouveau signe, placé d'après le cadre` : `+ nouveau signe en fin de rangée ${r}`))));
      choixSigne.value = choisi || '';
      majSigne();
    };
    const majSigne = () => {
      const s = signe(choixSigne.value);
      liste.replaceChildren(...(s?.alternatives || []).map((a) => h('option', { value: saisieCandidat(a.lettre) })));
      statut.value = s?.statut || 'pointee';
    };
    const proposer = () => {
      const lg = E.lignes.find((l) => l.id === choixLigne.value);
      const geo = lg ? geometrieCadre(E, p.image, lg.id, p.cadre) : null;
      const m = geo ? signeCorrespondant(E, geo, p.image, p.id) : null;
      if (!lg) info.textContent = 'Cadre hors ligne : sa position n\'est pas calculée.';
      else if (!geo) info.textContent = 'Taille de l\'image inconnue : position non calculée.';
      else info.textContent = `≈ ${fr(geo.fin_mm)} mm de la fin de ligne${geo.provisoire ? ' (échelle provisoire)' : ''} · largeur ${fr(geo.largeur_mm)} mm · `
        + (m ? `signe déjà placé à ${fr(m.ecart, 2)} mm d'écart` : 'aucun signe déjà placé à cette position');
      if (nouvelle) remplirSignes(m ? m.signe.id : lg ? `nouveau:${lg.rangee}` : ui.signe || '');
      else remplirSignes(p.signe);
    };
    choixLigne.addEventListener('change', proposer);
    choixSigne.addEventListener('change', majSigne);
    lettre.addEventListener('input', () => { if (lettre.value.startsWith('.')) statut.value = 'trace'; });
    proposer();

    const fermer = (r) => { d.onclose = null; d.close(); fini(r); };
    d.replaceChildren(h('form', { method: 'dialog', onsubmit: async (e) => {
      e.preventDefault();
      const sid = choixSigne.value;
      if (!sid) return toast('Choisissez le signe concerné.', true);
      let s;
      if (sid.startsWith('nouveau:')) {
        const r = parseInt(sid.split(':')[1], 10);
        s = nouveauSigne(r, ordreApres(r));
      } else s = signe(sid);
      const brut = lettre.value.trim();
      const trace = brut.startsWith('.');
      const probables = brut.replace(/^[.?]+/, '');
      const nomImage = `« ${im?.titre || im?.fichier || 'image'} »`;
      s.alternatives ||= [];
      if (sens.value !== 'contre') {
        ajouterCandidats(s, probables, 'probable', `Lu sur ${nomImage}.`);
        ajouterCandidats(s, possibles.value, 'possible', `Proposé d'après ${nomImage}.`);
      }
      ajouterCandidats(s, exclus.value, 'exclue', `d'après ${nomImage}${comm.value.trim() ? ` : ${comm.value.trim()}` : ''}`);
      s.statut = trace ? 'trace' : statut.value;
      const premiere = lireCandidats(probables)[0] || '';
      Object.assign(p, { signe: s.id, ligne: choixLigne.value || false, sens: sens.value, lettre: premiere, qualite: +qualite.value, commentaire: comm.value.trim() });
      if (nouvelle) { p.auteur = E.auteur; p.date = maintenant(); }
      ui.signe = s.id; ui.preuve = p.id;
      fermer(p);
      await sauver('signes', s, false);
      await sauver('preuves', p, false);
      await recalculerTout(true);
    } },
      h('h2', {}, nouvelle ? 'Nouveau cadre' : 'Modifier le cadre'),
      h('div', { class: 'grille2' },
        champ('Ligne', choixLigne),
        champ('Lettre lue ou probables', lettre, 'ΝΗ = deux probables · (ΛΙ) = deux lettres en un signe · ? = non lue · . = trace (suivi de probables : .ΝΗ)')), liste,
      h('div', { class: 'grille2' },
        champ('Autres candidats possibles', possibles),
        champ('Candidats exclus', exclus, 'motif : le commentaire ci-dessous')),
      h('p', { class: 'info-position' }, info),
      champ('Signe', choixSigne),
      h('div', { class: 'grille2' },
        champ('Statut (Leyde)', statut),
        champ('Sens de la preuve', sens)),
      h('details', {},
        h('summary', {}, 'Qualité et commentaire'),
        champ('Qualité de cette image pour ce signe', qualite, '0 = inutilisable, 5 = décisive'),
        champ('Commentaire', comm)),
      h('div', { class: 'boutons' },
        nouvelle ? null : h('button', { type: 'button', class: 'danger', onclick: async () => {
          if (!confirm('Supprimer ce cadre ?')) return;
          fermer(null);
          await supprimer('preuves', p.id); ui.preuve = null;
          await recalculerTout(true);
        } }, 'Supprimer'),
        h('button', { type: 'button', onclick: () => fermer(null) }, 'Annuler'),
        h('button', { class: 'primaire', type: 'submit' }, 'Enregistrer (Entrée)'))));
    d.onclose = () => fini(null);
    d.showModal();
    lettre.focus();
  });
}

// ---------- restitution par rangée ----------
const STATUTS_RESTITUTION = { proposee: 'proposée', retenue: 'retenue', ecartee: 'écartée' };
const rangeeObj = (r) => E.rangees.find((o) => o.rangee === r);

function restitutionRangee(r) {
  const o = rangeeObj(r) || { id: `r-${r}`, rangee: r, restitution: '', justification: '', statut: 'proposee' };
  const maj = (k) => async (e) => { o[k] = e.target.value; await sauver('rangees', o); };
  const saisie = traduireGrec(h('input', { class: 'grec', value: o.restitution || '', placeholder: 'ex. ΤΗΝ̣ [ΦΥϹΙ]Ν', onchange: maj('restitution') }));
  const point = h('button', { type: 'button', title: 'Ajoute un point souscrit à la lettre avant le curseur', onclick: () => {
    const i = saisie.selectionStart;
    saisie.value = saisie.value.slice(0, i) + POINT + saisie.value.slice(i);
    saisie.setSelectionRange(i + 1, i + 1); saisie.focus();
  } }, 'point souscrit');
  return h('details', { class: 'restitution', open: !!o.restitution },
    h('summary', {}, o.restitution
      ? [' · restitution ', h('span', { class: 'grec' }, o.restitution), ` (${STATUTS_RESTITUTION[o.statut] || o.statut})`]
      : ' · + restitution'),
    h('div', { class: 'restitution-corps' },
      champ('Restitution (crochets [ ] pour les lettres suppléées)', h('div', { class: 'ligne' }, saisie, point)),
      h('div', { class: 'grille2' },
        champ('Statut', h('select', { onchange: maj('statut') },
          Object.entries(STATUTS_RESTITUTION).map(([k, v]) => h('option', { value: k, selected: o.statut === k }, v)))),
        h('span')),
      champ('Justification (sens, parallèles, nombre de lettres)', h('textarea', { rows: 3, value: o.justification || '', onchange: maj('justification') }))));
}

function contexte() {
  return {
    E, h, leyde, lacuneTexte, etendue, voisinDroit, fusionPossible, signesDe, rangees, retenue, preuvesDe, image, signe, positionTexte, positionFin,
    vignette, chargerImage, STATUTS, SENS, STATUTS_RESTITUTION, POINT, dateCourte, rangeeObj, sauver, champ, toast,
    rendre, rafraichirGit, ajouterCandidats,
  };
}

// ---------- vue git ----------
let etatGit = null;
async function rafraichirGit() {
  try { etatGit = await api('GET', '/api/git/etat'); } catch { etatGit = null; }
  const n = etatGit?.modifications.filter((l) => /\s(data|images)\//.test(l)).length || 0;
  $('#etat-git').replaceChildren(etatGit ? h('a', { href: '#/git', class: n ? 'a-faire' : '' },
    n ? `${n} fichier(s) non enregistré(s) dans Git` : `À jour · ${etatGit.branche}`) : '');
  if (ui.vue === 'git') rendre();
}

function vueGit() {
  const message = h('textarea', { rows: 3, placeholder: 'Ex. : R3 — d lu Α d\'après la nouvelle image Reader V3' });
  const sortie = h('pre', { class: 'sortie' });
  const lancer = async (url, corps) => {
    try {
      const r = await api('POST', url, corps);
      sortie.textContent = r.sortie || 'Fait.';
      toast('Fait.');
    } catch (e) { sortie.textContent = e.message; toast('Échec — voir le détail.', true); }
    rafraichirGit();
  };
  return h('section', { class: 'vue-git' },
    h('h2', {}, 'Enregistrer et synchroniser avec l\'équipe'),
    h('p', {}, `Vous êtes ${E.auteur} (nom Git). Branche : ${etatGit?.branche || '?'}.`),
    h('h3', {}, 'Modifications en attente'),
    etatGit?.modifications.length ? h('ul', { class: 'modifs' }, etatGit.modifications.map((l) => h('li', {}, h('code', {}, l)))) : h('p', { class: 'aide' }, 'Rien à enregistrer.'),
    h('ol', { class: 'etapes' },
      h('li', {}, champ('1. Décrire ce qui a changé', message),
        h('button', { class: 'primaire', onclick: () => lancer('/api/git/enregistrer', { message: message.value }) }, 'Enregistrer (commit)')),
      h('li', {}, h('p', {}, '2. Récupérer le travail des autres puis envoyer le vôtre (pull --rebase, puis push).'),
        h('button', { onclick: () => lancer('/api/git/synchroniser', {}) }, 'Synchroniser'))),
    sortie);
}

// ---------- navigation ----------
function route() {
  const [, vue, id] = location.hash.split('/');
  ui.vue = ['transcription', 'images', 'opus', 'edition', 'git'].includes(vue) ? vue : 'transcription';
  if (ui.vue === 'images') {
    ui.image = id || ui.image || E.images[0]?.id || null;
    if (!image(ui.image)) ui.image = E.images[0]?.id || null;
  }
  rendre();
  if (ui.vue === 'images' && ui.preuve) {
    requestAnimationFrame(() => $('.cadre.choisi')?.scrollIntoView({ block: 'center', inline: 'center' }));
  }
}

window.addEventListener('hashchange', route);

(async function demarrer() {
  try {
    E = await api('GET', '/api/etat');
  } catch (e) {
    $('#app').textContent = `Serveur injoignable : ${e.message}`;
    return;
  }
  const erreurs = Object.values(E).flat().filter((o) => o && o._erreur);
  if (erreurs.length) toast(`${erreurs.length} fichier(s) illisible(s) : ${erreurs.map((o) => o.id).join(', ')}`, true);
  for (const c of ['images', 'signes', 'preuves', 'rangees', 'projet', 'lignes', 'propositions']) E[c] = (E[c] || []).filter((o) => !o._erreur);
  route();
  rafraichirGit();
  recalculerTout();
})();
