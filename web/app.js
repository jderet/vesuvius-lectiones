// vesuvius-lectiones — interface locale (sans dépendance).

import { vueEdition } from './edition.js';

const TRANSLIT = { a: 'Α', b: 'Β', g: 'Γ', d: 'Δ', e: 'Ε', z: 'Ζ', h: 'Η', q: 'Θ', i: 'Ι', k: 'Κ', l: 'Λ', m: 'Μ', n: 'Ν', c: 'Ξ', o: 'Ο', p: 'Π', r: 'Ρ', s: 'Σ', j: 'Ϲ', t: 'Τ', u: 'Υ', f: 'Φ', x: 'Χ', y: 'Ψ', w: 'Ω' };
const PALETTE = 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣϹΤΥΦΧΨΩ';
const STATUTS = { sure: 'sûre', pointee: 'douteuse (pointée)', trace: 'trace illisible' };
const SENS = { pour: 'pour', contre: 'contre', observation: 'observation' };
const POINT = '̣';

let E = { auteur: '', images: [], signes: [], preuves: [], rangees: [], projet: [] };
const ui = { vue: 'transcription', image: null, signe: null, preuve: null, zoom: 1, historique: null };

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

async function sauver(coll, obj) {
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
  rendre();
  rafraichirGit();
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
const rangees = () => [...new Set([1, 2, 3, 4, ...E.signes.map((s) => s.rangee)])].sort((a, b) => a - b);
const signesDe = (r) => E.signes.filter((s) => s.rangee === r).sort((a, b) => a.ordre - b.ordre);
const retenue = (s) => (s.alternatives || []).find((a) => !a.ecartee);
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
  const v = E.signes.filter((s) => s.type !== 'lacune' && +s.mesures?.largeur_mm > 0).map((s) => +s.mesures.largeur_mm);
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
    } else { min += 1; if (max !== null) max += 1; }
  }
  if (s.type === 'lacune') return { min: min + 1, max: max === null ? null : max + (s.lacune?.max ?? 1) };
  return { min: min + 1, max: max === null ? null : max + 1 };
}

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
  app.replaceChildren();
  if (ui.vue === 'transcription') app.append(h('div', { class: 'disposition deux' }, vueTranscription(), panneau()));
  else if (ui.vue === 'images') app.append(h('div', { class: 'disposition trois' }, listeImages(), vueImage(), panneau()));
  else if (ui.vue === 'edition') app.append(vueEdition(contexte()));
  else app.append(vueGit());
  if (defilement && $('.panneau')) $('.panneau').scrollTop = defilement;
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
      h('div', { class: 'rangee-titre' }, `Rangée ${r}`, restitutionRangee(r)),
      h('div', { class: 'tuiles' },
        h('div', { class: 'ajouts', title: 'Ajouter à gauche des signes déjà placés' },
          h('button', { onclick: () => creerEtSelectionner(nouveauSigne(r, ordreDebut(r))) }, '+ signe ←'),
          h('button', { onclick: () => creerEtSelectionner(nouveauSigne(r, ordreDebut(r), 'lacune')) }, '+ lacune ←')),
        signesDe(r).map(tuile),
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
    return h('button', { class: 'tuile lacune' + choisi, onclick: () => selectionner(s.id) },
      h('span', { class: 'glyphe' }, lacuneTexte(s)),
      s.lacune?.largeur_mm ? h('span', { class: 'sous' }, `${s.lacune.largeur_mm} mm`) : null,
      h('span', { class: 'position' }, `occupe ${positionTexte(s)}`));
  }
  const alts = (s.alternatives || []).filter((a) => !a.ecartee).map((a) => a.lettre);
  return h('button', { class: `tuile statut-${s.statut}${choisi}`, onclick: () => selectionner(s.id) },
    h('span', { class: 'etiq' }, s.etiquette || ''),
    h('span', { class: 'glyphe grec' }, leyde(s)),
    h('span', { class: 'sous grec' }, alts.length > 1 ? alts.join(' / ') : ' '),
    h('span', { class: 'position' }, positionTexte(s)),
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
  const maj = (f) => async () => { f(); await sauver('signes', s); };
  const r = s.rangee;
  return h('aside', { class: 'panneau' },
    h('div', { class: 'panneau-titre' },
      h('h2', {}, s.type === 'lacune' ? `Lacune · rangée ${r}` : `Signe · rangée ${r}`, h('small', { class: 'meta' }, ` · ${positionTexte(s)}`)),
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
  const ps = preuvesDe(s.id);
  if (!confirm(`Supprimer ${nomSigne(s)}${ps.length ? ` et ses ${ps.length} preuve(s)` : ''} ? (Récupérable dans Git tant que rien n'est enregistré, ou via l'historique.)`)) return;
  for (const p of ps) await supprimer('preuves', p.id);
  await supprimer('signes', s.id);
  ui.signe = null;
  rendre();
  rafraichirGit();
}

function panneauLacune(s, maj) {
  const l = s.lacune || (s.lacune = {});
  const lm = largeurMoyenne();
  const suggestion = lm && l.largeur_mm ? l.largeur_mm / lm.moyenne : null;
  return h('section', {},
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
  const nouvelle = traduireGrec(h('input', { class: 'grec saisie-lettre', placeholder: 'Ν', maxlength: 4, autocomplete: 'off' }));
  const argument = h('textarea', { rows: 2, placeholder: 'Pourquoi cette lettre ? (traits visibles, images, comparaison avec d\'autres signes)' });
  const ajouter = async () => {
    const lettre = nouvelle.value.trim();
    if (!lettre) return toast('Indiquez une lettre.', true);
    s.alternatives.push({ lettre, argument: argument.value.trim(), auteur: E.auteur, date: maintenant(), ecartee: false, raison: '' });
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
      h('h3', {}, 'Lectures possibles'),
      h('p', { class: 'aide' }, 'La première lecture non écartée est retenue. Classez-les avec ↑ ↓.'),
      s.alternatives.length ? h('ol', { class: 'alternatives' }, s.alternatives.map((a, i) => alternative(s, a, i))) : h('p', { class: 'aide' }, 'Aucune lecture proposée.'),
      h('div', { class: 'ajout-alt' },
        h('div', { class: 'palette' }, [...PALETTE].map((c) => h('button', { type: 'button', class: 'grec', onclick: () => { nouvelle.value += c; nouvelle.focus(); } }, c))),
        h('div', { class: 'ligne' }, nouvelle, h('small', {}, 'Saisie latine convertie (q = Θ, c = Ξ, y = Ψ, w = Ω, j = Ϲ)')),
        argument,
        h('button', { class: 'primaire', onclick: ajouter }, 'Ajouter cette lecture'))),
    h('section', {},
      h('h3', {}, 'Mesures et notes'),
      h('div', { class: 'grille2' },
        champ('Hauteur (mm)', h('input', { inputmode: 'decimal', value: s.mesures.hauteur_mm ?? '', onchange: (e) => maj(() => (s.mesures.hauteur_mm = nombre(e.target.value)))() })),
        champ('Largeur (mm)', h('input', { inputmode: 'decimal', value: s.mesures.largeur_mm ?? '', onchange: (e) => maj(() => (s.mesures.largeur_mm = nombre(e.target.value)))() }))),
      champ('Notes', h('textarea', { rows: 3, value: s.notes || '', onchange: (e) => maj(() => (s.notes = e.target.value))() }))),
    galerie(s),
  ];
}

function alternative(s, a, i) {
  const n = s.alternatives.length;
  const echanger = async (j) => {
    [s.alternatives[i], s.alternatives[j]] = [s.alternatives[j], s.alternatives[i]];
    await sauver('signes', s);
  };
  const ps = preuvesDe(s.id).filter((p) => p.lettre === a.lettre);
  return h('li', { class: a.ecartee ? 'ecartee' : (a === retenue(s) ? 'retenue' : '') },
    h('div', { class: 'alt-tete' },
      h('span', { class: 'grec lettre' }, a.lettre),
      h('span', { class: 'meta' }, `${a.auteur || '?'} · ${dateCourte(a.date)}`,
        ps.length ? ` · preuves : ${ps.filter((p) => p.sens === 'pour').length} pour, ${ps.filter((p) => p.sens === 'contre').length} contre` : ''),
      h('span', { class: 'outils' },
        h('button', { disabled: i === 0, title: 'Monter', onclick: () => echanger(i - 1) }, '↑'),
        h('button', { disabled: i === n - 1, title: 'Descendre', onclick: () => echanger(i + 1) }, '↓'),
        a.ecartee
          ? h('button', { onclick: async () => { a.ecartee = false; await sauver('signes', s); } }, 'Rétablir')
          : h('button', { onclick: async () => {
            const raison = prompt(`Pourquoi écarter ${a.lettre} ?`);
            if (raison === null) return;
            a.ecartee = true; a.raison = raison; a.ecartee_par = E.auteur; a.ecartee_le = maintenant();
            await sauver('signes', s);
          } }, 'Écarter'))),
    h('textarea', { rows: 2, value: a.argument || '', placeholder: 'Argument', onchange: async (e) => { a.argument = e.target.value; await sauver('signes', s); } }),
    a.ecartee ? h('p', { class: 'raison' }, `Écartée${a.ecartee_par ? ` par ${a.ecartee_par}` : ''} : ${a.raison || '(sans raison)'}`) : null);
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
          (v.alternatives || []).map((a) => `${a.lettre}${a.ecartee ? ' [écartée]' : ''}`).join(', ') || 'aucune lecture']) : null);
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
      return h('li', { class: ui.image === im.id ? 'choisie' : '' },
        h('a', { href: `#/images/${im.id}` },
          h('img', { src: '/' + im.fichier, alt: '', loading: 'lazy' }),
          h('span', {}, im.titre || im.fichier, h('small', {}, `${n} cadre(s)`))));
    })));
}

async function televerser(fichiers) {
  let derniere = null;
  for (const f of fichiers) {
    try {
      const r = await api('POST', `/api/televerser?nom=${encodeURIComponent(f.name)}`, f, true);
      const im = { id: nouvelId('i'), fichier: r.fichier, titre: f.name.replace(/\.[^.]+$/, ''), ajoutee_par: E.auteur, ajoutee_le: maintenant() };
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

function vueImage() {
  const im = image(ui.image);
  if (!im) return h('section', { class: 'visionneuse vide' }, h('p', {}, E.images.length ? 'Choisissez une image.' : 'Ajoutez une première image d\'examen.'));
  const maj = (k) => async (e) => { im[k] = e.target.value; await sauver('images', im); };
  const cadres = E.preuves.filter((p) => p.image === im.id);
  const zone = h('div', { class: 'zone-image', style: `width:${ui.zoom * 100}%` },
    h('img', { src: '/' + im.fichier, alt: im.titre || '', draggable: 'false' }),
    cadres.map((p) => {
      const s = signe(p.signe);
      return h('button', {
        class: `cadre sens-${p.sens}${ui.signe === p.signe ? ' du-signe' : ''}${ui.preuve === p.id ? ' choisi' : ''}`,
        style: `left:${p.cadre.x * 100}%;top:${p.cadre.y * 100}%;width:${p.cadre.l * 100}%;height:${p.cadre.h * 100}%`,
        title: `${nomSigne(s)} — ${SENS[p.sens]} ${p.lettre || ''}`,
        onclick: () => selectionner(p.signe, p.id),
      }, h('span', {}, s ? (s.etiquette || leyde(s)) : '?', p.lettre ? ` ${p.lettre}` : ''));
    }));
  activerDessin(zone, im);
  return h('section', { class: 'visionneuse' },
    h('details', { class: 'meta-image', open: !im.volume },
      h('summary', {}, h('strong', {}, im.titre || im.fichier), h('span', { class: 'meta' }, ` · ${[im.volume, im.resolution_um && `${im.resolution_um} µm`, im.site, im.surface, im.encre_modele].filter(Boolean).join(' · ') || 'métadonnées à compléter'}`)),
      h('div', { class: 'grille-meta' }, CHAMPS_IMAGE.map(([k, lib, long]) => champ(lib,
        long ? h('textarea', { rows: 2, value: im[k] || '', onchange: maj(k) }) : h('input', { value: im[k] || '', onchange: maj(k) })))),
      h('p', { class: 'meta' }, `Fichier : ${im.fichier} · ajoutée par ${im.ajoutee_par || '?'} le ${dateCourte(im.ajoutee_le)} `,
        h('button', { class: 'lien danger', onclick: () => supprimerImage(im) }, 'supprimer l\'image'))),
    h('div', { class: 'barre' },
      h('button', { onclick: () => { ui.zoom = Math.max(0.5, ui.zoom / 1.25); rendre(); } }, '−'),
      h('span', {}, `${Math.round(ui.zoom * 100)} %`),
      h('button', { onclick: () => { ui.zoom = Math.min(8, ui.zoom * 1.25); rendre(); } }, '+'),
      h('span', { class: 'aide' }, 'Glissez sur l\'image pour cadrer un signe ; cliquez sur un cadre pour ouvrir le signe.')),
    h('div', { class: 'cadre-defilant' }, zone));
}

function activerDessin(zone, im) {
  let depart = null, rect = null;
  const pos = (e) => {
    const b = zone.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) };
  };
  zone.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.cadre')) return;
    e.preventDefault();
    zone.setPointerCapture(e.pointerId);
    depart = pos(e);
    rect = h('div', { class: 'cadre en-cours' });
    zone.append(rect);
  });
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
    for (const k in cadre) cadre[k] = +cadre[k].toFixed(5);
    editerPreuve({ id: nouvelId('p'), image: im.id, cadre, signe: ui.signe, sens: 'pour', lettre: '', qualite: 3, commentaire: '' }, true)
      .finally(() => rect.remove());
  });
}

async function supprimerImage(im) {
  const ps = E.preuves.filter((p) => p.image === im.id);
  if (!confirm(`Retirer l'image « ${im.titre || im.fichier} »${ps.length ? ` et ses ${ps.length} cadre(s)` : ''} ? Le fichier reste dans images/.`)) return;
  for (const p of ps) await supprimer('preuves', p.id);
  await supprimer('images', im.id);
  location.hash = '#/images';
  rafraichirGit();
}

// ---------- dialogue de preuve ----------
function editerPreuve(p, nouvelle = false) {
  return new Promise((fini) => {
    const d = $('#dialogue');
    const choixSigne = h('select', { required: true },
      h('option', { value: '' }, '— choisir —'),
      rangees().map((r) => h('optgroup', { label: `Rangée ${r}` },
        signesDe(r).filter((s) => s.type !== 'lacune').map((s) => h('option', { value: s.id, selected: s.id === p.signe }, nomSigne(s))),
        h('option', { value: `nouveau:${r}` }, `+ nouveau signe en fin de rangée ${r}`))));
    const lettre = traduireGrec(h('input', { class: 'grec', value: p.lettre || '', maxlength: 4, list: 'lettres-signe', placeholder: 'facultatif' }));
    const liste = h('datalist', { id: 'lettres-signe' });
    const majListe = () => {
      const s = signe(choixSigne.value);
      liste.replaceChildren(...(s?.alternatives || []).map((a) => h('option', { value: a.lettre })));
    };
    choixSigne.addEventListener('change', majListe);
    majListe();
    const sens = h('select', {}, Object.entries(SENS).map(([k, v]) => h('option', { value: k, selected: p.sens === k }, v)));
    const qualite = h('input', { type: 'range', min: 0, max: 5, value: p.qualite ?? 3 });
    const comm = h('textarea', { rows: 3, value: p.commentaire || '', placeholder: 'Ce que montre ce cadre (traits, ligatures, ombres d\'encre…)' });
    const fermer = (r) => { d.close(); fini(r); };
    d.replaceChildren(h('form', { method: 'dialog', onsubmit: async (e) => {
      e.preventDefault();
      let sid = choixSigne.value;
      if (!sid) return toast('Choisissez le signe concerné.', true);
      if (sid.startsWith('nouveau:')) {
        const r = parseInt(sid.split(':')[1], 10);
        const s = nouveauSigne(r, ordreApres(r));
        await sauver('signes', s);
        sid = s.id;
      }
      Object.assign(p, { signe: sid, sens: sens.value, lettre: lettre.value.trim(), qualite: +qualite.value, commentaire: comm.value.trim() });
      if (nouvelle) { p.auteur = E.auteur; p.date = maintenant(); }
      ui.signe = sid; ui.preuve = p.id;
      await sauver('preuves', p);
      fermer(p);
    } },
      h('h2', {}, nouvelle ? 'Nouvelle preuve' : 'Modifier la preuve'),
      champ('Signe', choixSigne),
      h('div', { class: 'grille2' },
        champ('Sens', sens, 'pour / contre la lecture indiquée'),
        champ('Lecture visée', lettre)), liste,
      champ('Qualité de cette image pour ce signe', qualite, '0 = inutilisable, 5 = décisive'),
      champ('Commentaire', comm),
      h('div', { class: 'boutons' },
        nouvelle ? null : h('button', { type: 'button', class: 'danger', onclick: async () => {
          if (!confirm('Supprimer ce cadre ?')) return;
          await supprimer('preuves', p.id); ui.preuve = null; rendre(); rafraichirGit(); fermer(null);
        } }, 'Supprimer'),
        h('button', { type: 'button', onclick: () => fermer(null) }, 'Annuler'),
        h('button', { class: 'primaire', type: 'submit' }, 'Enregistrer'))));
    d.onclose = () => fini(null);
    d.showModal();
    (p.signe ? lettre : choixSigne).focus();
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
    E, h, leyde, lacuneTexte, signesDe, rangees, retenue, preuvesDe, image, signe, positionTexte, positionFin,
    vignette, chargerImage, STATUTS, SENS, STATUTS_RESTITUTION, POINT, dateCourte, rangeeObj, sauver, champ, toast,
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
  ui.vue = ['transcription', 'images', 'edition', 'git'].includes(vue) ? vue : 'transcription';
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
  for (const c of ['images', 'signes', 'preuves', 'rangees', 'projet']) E[c] = (E[c] || []).filter((o) => !o._erreur);
  route();
  rafraichirGit();
})();
