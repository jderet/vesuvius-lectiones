// Propositions de mots par Claude Opus 5.5, appelé par le serveur local via la CLI
// Claude Code (abonnement de chaque membre). Chaque appel est conservé dans
// data/propositions/ avec son prompt, sa réponse et le sort que l'équipe lui réserve.

const SYSTEME = `Tu es un papyrologue et helléniste spécialiste des papyrus d'Herculanum (bibliothèque de la Villa des Papyrus, en grande partie des œuvres de Philodème de Gadara et d'autres textes épicuriens).
On te donne la lecture, signe par signe, de quelques lignes consécutives d'un rouleau carbonisé lu sur des images d'examen (tomographie, modèle de détection d'encre). L'écriture est une majuscule grecque continue, sans accents, sans esprits, sans séparation des mots. La fin de chaque ligne est connue ; les mots peuvent être coupés en fin de ligne, selon les règles de coupe syllabique.
Ta tâche : proposer des mots ou des restitutions compatibles avec les lettres vues.

Règles :
- Respecte les lettres sûres. Pour une lettre douteuse, préfère les candidats probables, puis les possibles. Une lettre exclue ne doit être réintroduite que si tu l'argumentes explicitement dans « contestations ».
- Les nombres de lettres des lacunes sont des estimations (fourchettes) : reste dans la fourchette ou dis pourquoi tu en sors.
- Un signe peut représenter une lettre ou deux (ligature ou lettres serrées) : ses candidats le disent. Dans « lettres », un signe peut recevoir deux lettres. Inversement, deux signes voisins peuvent n'être qu'une lettre : donne-la alors au premier et \"\" (chaîne vide) au second.
- Si des images sont jointes, regarde-les avec l'outil Read avant de répondre ; elles peuvent te faire contester une lecture.
- Classe tes propositions de la plus vraisemblable à la moins vraisemblable, et donne-en plusieurs quand le texte le permet, y compris partielles (un seul mot sûr vaut mieux qu'une phrase inventée).
- Pour chaque mot rare ou décisif, cite des attestations précises (auteur, œuvre, passage ; Philodème en priorité, sinon d'autres auteurs, ou les dictionnaires LSJ, Montanari). N'invente jamais une référence : si tu n'es pas sûr d'un passage, écris « à vérifier ».
- Écris en français. Le texte grec est en majuscules sans accents dans « texte » (conventions de Leyde : [ ] pour les lettres suppléées, point souscrit pour une lettre douteuse, lignes séparées par « | »), avec accents et espaces dans « decoupage ».`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['propositions', 'remarques'],
  properties: {
    propositions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['rangees', 'texte', 'decoupage', 'sens', 'confiance', 'lettres', 'attestations', 'objections', 'contestations'],
        properties: {
          rangees: { type: 'array', items: { type: 'integer' }, description: 'Numéros des rangées couvertes' },
          texte: { type: 'string', description: 'Restitution en Leyde, majuscules sans accents, lignes séparées par « | »' },
          decoupage: { type: 'string', description: 'Le même texte en mots, avec accents' },
          sens: { type: 'string', description: 'Traduction ou paraphrase en français' },
          confiance: { type: 'string', enum: ['haute', 'moyenne', 'faible'] },
          lettres: {
            type: 'array',
            description: 'Lettre que la proposition suppose pour chaque signe douteux ou illisible, avec son identifiant',
            items: { type: 'object', additionalProperties: false, required: ['signe', 'lettre'], properties: { signe: { type: 'string' }, lettre: { type: 'string' } } },
          },
          attestations: {
            type: 'array',
            items: { type: 'object', additionalProperties: false, required: ['reference', 'note'], properties: { reference: { type: 'string' }, note: { type: 'string' } } },
          },
          objections: { type: 'string', description: 'Difficultés de la proposition' },
          contestations: {
            type: 'array',
            description: 'Lectures de l\'équipe que la proposition remet en cause',
            items: { type: 'object', additionalProperties: false, required: ['signe', 'lecture', 'raison'], properties: { signe: { type: 'string' }, lecture: { type: 'string' }, raison: { type: 'string' } } },
          },
        },
      },
    },
    remarques: { type: 'string', description: 'Remarques générales, notamment sur les images' },
  },
};

const EFFORTS = { medium: 'moyen', high: 'élevé', xhigh: 'très élevé', max: 'maximal' };
const CONFIANCES = { haute: 'haute', moyenne: 'moyenne', faible: 'faible' };
const STATUTS = { ouverte: 'ouverte', retenue: 'retenue', rejetee: 'rejetée' };
const MAX_IMAGES = 30;

const etat = { connexion: null, enCours: null, debut: 0, options: null, ouvert: null };

const avisDe = (a) => (a.ecartee ? 'exclue' : a.avis === 'probable' ? 'probable' : 'possible');

// ---------- construction de la demande ----------
function optionsParDefaut(c) {
  const avecSignes = c.rangees().filter((r) => c.signesDe(r).length);
  return { rangees: new Set(avecSignes), consigne: '', decoupes: true, bandes: true, effort: 'high' };
}

function decrireSigne(c, s) {
  if (s.type === 'lacune') {
    const l = s.lacune || {};
    const n = l.min == null && l.max == null ? 'longueur inconnue' : l.min === l.max || l.max == null ? `c. ${l.min} lettres` : `${l.min ?? '?'} à ${l.max} lettres`;
    return `lacune, ${n}${l.largeur_mm ? ` (${String(l.largeur_mm).replace('.', ',')} mm)` : ''}`;
  }
  const alts = s.alternatives || [];
  const groupe = (av) => alts.filter((a) => avisDe(a) === av);
  const parties = [];
  const statut = { sure: 'lettre sûre', pointee: 'lettre douteuse', trace: 'trace illisible' }[s.statut] || s.statut;
  const ret = s.statut !== 'trace' ? alts.find((a) => !a.ecartee) : null;
  parties.push(ret ? `${statut} ${ret.lettre}` : s.statut === 'trace' ? statut : 'non lue');
  const probables = groupe('probable').filter((a) => a !== ret).map((a) => a.lettre);
  const possibles = groupe('possible').filter((a) => a !== ret).map((a) => a.lettre);
  const exclus = groupe('exclue');
  if (probables.length) parties.push(`probables : ${probables.join(', ')}`);
  if (possibles.length) parties.push(`possibles : ${possibles.join(', ')}`);
  if (exclus.length) parties.push(`exclus : ${exclus.map((a) => `${a.lettre}${a.raison ? ` (${a.raison})` : ''}`).join(', ')}`);
  const args = alts.filter((a) => a.argument && !a.ecartee).map((a) => `${a.lettre} : ${a.argument}`);
  if (args.length) parties.push(`arguments : ${args.join(' ; ')}`);
  const e = c.etendue(s);
  if (c.fusionPossible(s)) parties.push(`pourrait ne former qu'une seule lettre avec le signe suivant [${c.voisinDroit(s).id}]${s.fusion.lettres ? ` (alors ${[...s.fusion.lettres].join(' ou ')})` : ''}${s.fusion.note ? ` : ${s.fusion.note}` : ''}`);
  if (e.max > 1) parties.push(e.min === e.max ? `ce signe vaut ${e.max} lettres` : `ce signe peut valoir ${e.min} ou ${e.max} lettres`);
  if (s.notes) parties.push(`note : ${s.notes}`);
  return parties.join(' ; ');
}

function signeDouteux(s) {
  return s.type !== 'lacune' && (s.statut !== 'sure' || !(s.alternatives || []).some((a) => !a.ecartee));
}

function construirePrompt(c, o, images, paquet = false) {
  const L = [];
  const p = c.E.projet.find((x) => x.id === 'projet');
  L.push(`Papyrus : ${p?.titre || 'PHerc. 0358'}.`);
  const rangs = [...o.rangees].sort((a, b) => a - b);
  L.push(`Rangées transmises : ${rangs.map((r) => `R?${r}`).join(', ')} (numérotation de l'équipe ; des numéros qui se suivent désignent des lignes consécutives).`);
  const larg = c.E.signes.filter((s) => s.type !== 'lacune' && (+s.mesures?.largeur_mm || s.largeur_cadre_mm)).map((s) => +s.mesures?.largeur_mm || s.largeur_cadre_mm);
  if (larg.length) L.push(`Largeur moyenne d'une lettre : ${(larg.reduce((a, b) => a + b) / larg.length).toFixed(1).replace('.', ',')} mm.`);
  L.push('');
  L.push('Chaque ligne est décrite de gauche à droite ; « fin −1 » est la dernière lettre avant la fin de ligne, qui est connue. Les identifiants entre crochets servent à désigner les signes dans ta réponse.');
  for (const r of rangs) {
    L.push('');
    L.push(`R?${r} — texte actuel (Leyde) : ${c.signesDe(r).map((s) => c.leyde(s)).join('') || '(vide)'}`);
    for (const s of c.signesDe(r)) {
      const mm = s.fin_mm != null ? `, ≈ ${String(s.fin_mm).replace('.', ',')} mm de la fin${s.fin_provisoire ? ' (échelle provisoire)' : ''}` : '';
      L.push(`- [${s.id}] ${c.positionTexte(s)}${mm} : ${decrireSigne(c, s)}`);
    }
    const rest = c.rangeeObj(r);
    if (rest?.restitution) L.push(`Restitution déjà envisagée par l'équipe (${rest.statut}) : ${rest.restitution}${rest.justification ? ` — ${rest.justification}` : ''}`);
  }
  if (images.length) {
    L.push('');
    L.push(paquet ? 'Images jointes (dossier images/ ; regarde-les avec l\'outil Read) :' : 'Images jointes (dans le dossier courant ; lis-les avec l\'outil Read) :');
    for (const im of images) L.push(`- ${im.nom} : ${im.description}`);
  }
  if (o.consigne.trim()) {
    L.push('');
    L.push(`Consigne particulière de l'équipe : ${o.consigne.trim()}`);
  }
  L.push('');
  L.push(paquet ? 'Écris l\'objet JSON demandé (voir schema.json) dans reponse.json.' : 'Réponds uniquement par l\'objet JSON demandé.');
  return L.join('\n');
}

// Découpe d'une région d'image en PNG (base64), agrandie pour être lisible.
async function decouper(c, im, region, minH = 220, maxL = 1600) {
  const el = await c.chargerImage('/' + im.fichier);
  const W = el.naturalWidth, H = el.naturalHeight;
  const sx = Math.max(0, region.x * W), sy = Math.max(0, region.y * H);
  const sw = Math.min(W - sx, region.l * W), sh = Math.min(H - sy, region.h * H);
  let k = Math.max(1, minH / sh);
  if (sw * k > maxL) k = maxL / sw;
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(sw * k));
  cv.height = Math.max(1, Math.round(sh * k));
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(el, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/png');
}

async function preparerImages(c, o) {
  const images = [];
  const sources = [];
  const rangs = [...o.rangees].sort((a, b) => a - b);
  if (o.bandes) {
    for (const r of rangs) {
      const lignes = c.E.lignes.filter((l) => l.rangee === r);
      // l'image où cette rangée a le plus de cadres
      const parImage = lignes.map((l) => ({ l, n: c.E.preuves.filter((p) => p.ligne === l.id).length })).sort((a, b) => b.n - a.n);
      const choix = parImage[0]?.l;
      const im = choix && c.image(choix.image);
      if (!im) continue;
      const xs = choix.points.map((p) => p.x), ys = choix.points.map((p) => p.y);
      const cadres = c.E.preuves.filter((p) => p.ligne === choix.id).map((p) => p.cadre);
      const y0 = Math.min(...ys, ...cadres.map((k) => k.y)), y1 = Math.max(...ys, ...cadres.map((k) => k.y + k.h));
      const x0 = Math.min(...xs, ...cadres.map((k) => k.x)), x1 = Math.max(...xs, ...cadres.map((k) => k.x + k.l));
      const mh = (y1 - y0) * 0.15;
      const region = { x: Math.max(0, x0 - 0.01), y: Math.max(0, y0 - mh), l: Math.min(1, x1 + 0.01) - Math.max(0, x0 - 0.01), h: (y1 - y0) + 2 * mh };
      images.push({ nom: `rangee-${r}.png`, description: `bande de la rangée R?${r} sur « ${im.titre || im.fichier} » (fin de ligne à droite)`, donnees: await decouper(c, im, region, 260) });
      sources.push({ nom: `rangee-${r}.png`, image: im.id, ligne: choix.id });
    }
  }
  if (o.decoupes) {
    for (const r of rangs) {
      for (const s of c.signesDe(r).filter(signeDouteux)) {
        if (images.length >= MAX_IMAGES) break;
        const p = c.preuvesDe(s.id)[0];
        const im = p && c.image(p.image);
        if (!im) continue;
        const k = p.cadre, m = 0.6;
        const region = { x: Math.max(0, k.x - k.l * m), y: Math.max(0, k.y - k.h * m), l: k.l * (1 + 2 * m), h: k.h * (1 + 2 * m) };
        const nom = `signe-${s.id}.png`;
        images.push({ nom, description: `signe [${s.id}] (R?${r}, ${c.positionTexte(s)}) au centre, sur « ${im.titre || im.fichier} », qualité ${p.qualite ?? '?'}/5`, donnees: await decouper(c, im, region, 240, 700) });
        sources.push({ nom, image: im.id, preuve: p.id, signe: s.id });
      }
    }
  }
  return { images, sources };
}

// ---------- vue ----------
export function vueOpus(c) {
  const { h } = c;
  etat.options ||= optionsParDefaut(c);
  if (!etat.connexion) verifierConnexion(c);
  const appels = c.E.propositions.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return h('section', { class: 'vue-opus' },
    h('div', { class: 'opus-colonne' },
      h('h2', {}, 'Propositions de mots par Claude Opus 5.5'),
      blocConnexion(c),
      formulaire(c),
      h('h2', { class: 'opus-historique-titre' }, `Appels conservés (${appels.length})`),
      appels.length ? appels.map((a) => carteAppel(c, a)) : h('p', { class: 'aide' }, 'Aucun appel pour l\'instant.')));
}

async function verifierConnexion(c, forcer = false) {
  if (etat.connexion && !forcer) return;
  etat.connexion = { verification: true };
  try {
    etat.connexion = await (await fetch('/api/opus/etat')).json();
  } catch (e) {
    etat.connexion = { connecte: false, message: e.message };
  }
  c.rendre();
}

function blocConnexion(c) {
  const { h } = c;
  const k = etat.connexion;
  if (!k || k.verification) return h('p', { class: 'aide' }, 'Vérification de la connexion à Claude…');
  if (k.connecte) {
    return h('p', { class: 'opus-connexion ok' },
      `Connecté à Claude (${k.methode || 'abonnement'}${k.abonnement ? ` · ${k.abonnement}` : ''}) · ${k.version || ''} `,
      h('button', { class: 'lien', onclick: () => verifierConnexion(c, true) }, 'revérifier'));
  }
  return h('div', { class: 'opus-connexion ko' },
    h('p', {}, h('strong', {}, k.chemin ? 'Claude Code n\'est pas connecté à votre compte.' : 'Claude Code n\'est pas installé.'),
      ' L\'atelier appelle Opus 5.5 avec votre abonnement Claude, par la commande ', h('code', {}, 'claude'), ' (Claude Code). À faire une fois, dans un terminal :'),
    h('ol', {},
      k.chemin ? null : h('li', {}, 'Installer Claude Code : ', h('code', {}, 'curl -fsSL https://claude.ai/install.sh | bash')),
      h('li', {}, 'Se connecter avec son compte Claude (abonnement Pro ou Max) : ', h('code', {}, 'claude auth login')),
      h('li', {}, 'Revenir ici et cliquer « revérifier ».')),
    k.chemin ? h('p', { class: 'aide' }, `CLI utilisée : ${k.chemin}. Pour en choisir une autre, lancez le serveur avec la variable LECTIONES_CLAUDE.`) : null,
    k.message ? h('p', { class: 'aide' }, k.message) : null,
    h('button', { onclick: () => verifierConnexion(c, true) }, 'revérifier'));
}

function formulaire(c) {
  const { h } = c;
  const o = etat.options;
  const apercu = h('pre', { class: 'opus-apercu' });
  const majApercu = () => {
    const n = [...o.rangees].reduce((t, r) => t + c.signesDe(r).filter(signeDouteux).length, 0);
    const imgs = (o.bandes ? o.rangees.size : 0) + (o.decoupes ? Math.min(n, MAX_IMAGES) : 0);
    apercu.textContent = `${construirePrompt(c, o, [])}\n\n— environ ${imgs} image(s) jointe(s)`;
  };
  majApercu();
  const enCours = !!etat.enCours;
  const chrono = h('span', { class: 'opus-chrono' });
  if (enCours) {
    const tic = () => { if (!etat.enCours) return; chrono.textContent = ` ${Math.round((Date.now() - etat.debut) / 1000)} s`; setTimeout(tic, 1000); };
    tic();
  }
  return h('div', { class: 'opus-formulaire' },
    h('div', { class: 'opus-rangees' }, h('span', {}, 'Rangées :'),
      c.rangees().map((r) => h('label', {},
        h('input', { type: 'checkbox', checked: o.rangees.has(r), disabled: enCours, onchange: (e) => { e.target.checked ? o.rangees.add(r) : o.rangees.delete(r); majApercu(); } }),
        ` R?${r} `, h('span', { class: 'grec' }, c.signesDe(r).map((s) => c.leyde(s)).join('') || '—')))),
    c.champ('Consigne (facultative)', h('textarea', { rows: 2, value: o.consigne, disabled: enCours, placeholder: 'ex. : chercher un verbe en fin de R?3 ; vérifier si R?2 peut commencer par un article', oninput: (e) => { o.consigne = e.target.value; majApercu(); } })),
    h('div', { class: 'opus-options' },
      h('label', {}, h('input', { type: 'checkbox', checked: o.decoupes, disabled: enCours, onchange: (e) => { o.decoupes = e.target.checked; majApercu(); } }), ' joindre la meilleure découpe de chaque signe douteux'),
      h('label', {}, h('input', { type: 'checkbox', checked: o.bandes, disabled: enCours, onchange: (e) => { o.bandes = e.target.checked; majApercu(); } }), ' joindre une bande par rangée'),
      h('label', {}, 'Effort ', h('select', { disabled: enCours, onchange: (e) => { o.effort = e.target.value; } },
        Object.entries(EFFORTS).map(([k, v]) => h('option', { value: k, selected: o.effort === k }, v))))),
    h('div', { class: 'opus-envoi' },
      h('button', { class: 'primaire', disabled: enCours || !o.rangees.size || !etat.connexion?.connecte, onclick: () => lancer(c) },
        enCours ? 'Opus 5.5 réfléchit…' : 'Demander à Opus 5.5'), chrono,
      h('span', { class: 'aide' }, ' Plusieurs minutes possibles ; l\'appel est décompté de votre abonnement.')),
    h('div', { class: 'opus-envoi' },
      h('button', { disabled: enCours || !o.rangees.size, onclick: () => telechargerPaquet(c) }, 'Télécharger le paquet pour Claude Code'),
      h('span', { class: 'aide' }, ' Sans CLI : un ZIP (CLAUDE.md, prompt, images, schéma) à ouvrir comme dossier dans une session Claude Code de l\'application de bureau ; vous importez ensuite reponse.json ici.')),
    h('details', {}, h('summary', {}, 'Voir le texte envoyé'), apercu));
}

async function corpsDemande(c, paquet = false) {
  const o = etat.options;
  const { images, sources } = await preparerImages(c, o);
  return {
    id: `o-${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 6)}`,
    rangees: [...o.rangees].sort((a, b) => a - b), consigne: o.consigne.trim(), effort: o.effort,
    systeme: SYSTEME, schema: SCHEMA, prompt: construirePrompt(c, o, images, paquet), images, sources_images: sources,
  };
}

async function telechargerPaquet(c) {
  etat.enCours = true;
  etat.debut = Date.now();
  c.rendre();
  try {
    const corps = await corpsDemande(c, true);
    const r = await fetch('/api/opus/paquet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erreur || `Erreur ${r.status}`);
    const octets = Uint8Array.from(atob(j.zip), (x) => x.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([octets], { type: 'application/zip' }));
    const lien = Object.assign(document.createElement('a'), { href: url, download: j.nom });
    document.body.append(lien);
    lien.click();
    lien.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    c.E.propositions.push(j.fiche);
    etat.ouvert = j.fiche.id;
    c.toast(`${j.nom} téléchargé ; l'appel attend sa réponse ci-dessous.`);
  } catch (e) {
    c.toast(`Paquet : ${e.message}`, true);
  } finally {
    etat.enCours = null;
    c.rendre();
    c.rafraichirGit();
  }
}

// Lit le JSON produit par Claude Code (fichier reponse.json ou texte collé, éventuellement entouré de ```).
function lireReponse(texte) {
  const debut = texte.indexOf('{'), fin = texte.lastIndexOf('}');
  if (debut < 0 || fin < debut) throw new Error('aucun objet JSON trouvé');
  let j;
  try { j = JSON.parse(texte.slice(debut, fin + 1)); } catch (e) { throw new Error(`JSON invalide : ${e.message}`); }
  if (!Array.isArray(j.propositions)) throw new Error('le champ « propositions » manque');
  const requis = SCHEMA.properties.propositions.items.required;
  j.propositions.forEach((p, i) => {
    const manque = requis.filter((k) => p[k] == null);
    if (manque.length) throw new Error(`proposition ${i + 1} : champ(s) manquant(s) ${manque.join(', ')}`);
    for (const k of ['rangees', 'lettres', 'attestations', 'contestations']) if (!Array.isArray(p[k])) throw new Error(`proposition ${i + 1} : « ${k} » doit être une liste`);
  });
  j.remarques ??= '';
  return j;
}

function blocImport(c, a) {
  const { h } = c;
  const zone = h('textarea', { rows: 4, placeholder: 'ou collez ici le contenu de reponse.json' });
  const importer = async (texte) => {
    try {
      a.reponse = lireReponse(texte);
      a.en_attente = false;
      a.date_reponse = new Date().toISOString();
      a.importe_par = c.E.auteur;
      etat.ouvert = a.id;
      await c.sauver('propositions', a);
      c.toast(`${a.reponse.propositions.length} proposition(s) importée(s).`);
    } catch (e) {
      c.toast(`Import : ${e.message}`, true);
    }
  };
  return h('div', { class: 'opus-import' },
    h('p', {}, h('strong', {}, 'En attente de réponse. '),
      'Ouvrez le dossier décompressé dans une session Claude Code (application de bureau, modèle Opus 5.5), envoyez « Fais la tâche décrite dans CLAUDE.md. », puis importez le fichier reponse.json produit.'),
    h('label', { class: 'bouton' }, 'Importer reponse.json',
      h('input', { type: 'file', accept: '.json,application/json,text/plain', hidden: true,
        onchange: async (e) => { const f = e.target.files[0]; if (f) await importer(await f.text()); } })),
    zone,
    h('button', { onclick: () => importer(zone.value) }, 'Importer le texte collé'));
}

async function lancer(c) {
  const o = etat.options;
  etat.enCours = true;
  etat.debut = Date.now();
  c.rendre();
  try {
    const corps = await corpsDemande(c);
    const r = await fetch('/api/opus', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erreur || `Erreur ${r.status}`);
    c.E.propositions.push(j);
    etat.ouvert = j.id;
    c.toast(`Opus 5.5 a répondu en ${Math.round(j.duree_s)} s.`);
  } catch (e) {
    c.toast(`Opus : ${e.message}`, true);
  } finally {
    etat.enCours = null;
    c.rendre();
    c.rafraichirGit();
  }
}

// ---------- résultats ----------
function carteAppel(c, a) {
  const { h } = c;
  const props = a.reponse?.propositions || [];
  const ouvert = etat.ouvert === a.id || etat.ouvert == null;
  return h('details', { class: 'opus-appel', open: ouvert },
    h('summary', {},
      h('strong', {}, new Date(a.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })),
      ` · ${a.auteur} · ${a.rangees.map((r) => `R?${r}`).join(', ')} · effort ${EFFORTS[a.effort] || a.effort}`,
      a.mode === 'paquet' ? ' · via Claude Code (paquet)' : ` · ${Math.round(a.duree_s || 0)} s`,
      a.en_attente ? ' · en attente' : ` · ${props.length} proposition(s)`,
      a.images_envoyees?.length ? ` · ${a.images_envoyees.length} image(s)` : ''),
    a.consigne ? h('p', { class: 'aide' }, `Consigne : ${a.consigne}`) : null,
    a.en_attente ? blocImport(c, a)
      : a.reponse ? null : h('div', {}, h('p', { class: 'alerte' }, 'Réponse non structurée :'), h('pre', { class: 'opus-apercu' }, a.brut || '(vide)')),
    props.map((p, i) => carteProposition(c, a, p, i)),
    a.reponse?.remarques ? h('p', { class: 'opus-remarques' }, h('strong', {}, 'Remarques : '), a.reponse.remarques) : null,
    h('details', {}, h('summary', {}, 'Texte envoyé'), h('pre', { class: 'opus-apercu' }, a.prompt)),
    a.en_attente ? h('button', { class: 'lien', onclick: async () => {
      if (!confirm('Supprimer cet appel en attente ?')) return;
      await fetch(`/api/propositions/${a.id}`, { method: 'DELETE' });
      c.E.propositions = c.E.propositions.filter((x) => x !== a);
      c.rendre();
      c.rafraichirGit();
    } }, 'supprimer cet appel') : null);
}

const nomSigneId = (c, id) => { const s = c.signe(id); return s ? `R?${s.rangee}, ${c.positionTexte(s)}${s.etiquette ? ` (${s.etiquette})` : ''}` : `${id} (signe inconnu)`; };

function etatLettre(c, id, lettre) {
  const s = c.signe(id);
  if (!s) return 'inconnu';
  const a = (s.alternatives || []).find((x) => x.lettre === lettre);
  if (!a) return 'nouvelle';
  return avisDe(a);
}

function carteProposition(c, a, p, i) {
  const { h } = c;
  const st = a.statuts?.[i]?.statut || 'ouverte';
  const fixerStatut = async (statut) => {
    a.statuts ||= {};
    a.statuts[i] = { statut, par: c.E.auteur, le: new Date().toISOString() };
    etat.ouvert = a.id;
    await c.sauver('propositions', a);
  };
  const origine = `Proposé par Opus 5.5 (appel du ${new Date(a.date).toLocaleDateString('fr-FR')}, proposition ${i + 1})`;
  const ajouterLettre = async (id, lettre, raison) => {
    const s = c.signe(id);
    if (!s) return c.toast('Signe inconnu.', true);
    c.ajouterCandidats(s, `(${lettre})`, 'possible', `${origine}${raison ? ` : ${raison}` : ''}.`);
    etat.ouvert = a.id;
    await c.sauver('signes', s);
    c.toast(`${lettre} ajouté comme candidat possible.`);
  };
  const utiliserRestitution = async () => {
    const lignes = p.texte.split('|').map((t) => t.trim());
    const rangs = p.rangees.slice().sort((x, y) => x - y);
    for (const [k, r] of rangs.entries()) {
      if (!lignes[k]) continue;
      const o = c.rangeeObj(r) || { id: `r-${r}`, rangee: r };
      if (o.restitution && !confirm(`Remplacer la restitution actuelle de R?${r} (« ${o.restitution} ») ?`)) continue;
      Object.assign(o, {
        restitution: lignes[k], statut: 'proposee',
        justification: `${origine}. ${p.sens}${p.attestations.length ? ` Attestations : ${p.attestations.map((x) => x.reference).join(' ; ')}.` : ''}`,
      });
      await c.sauver('rangees', o, false);
    }
    await fixerStatut('retenue');
    c.toast('Restitution reportée dans la Transcription (statut « proposée »).');
  };
  return h('div', { class: `opus-proposition statut-${st}` },
    h('div', { class: 'opus-prop-tete' },
      h('span', { class: `opus-confiance conf-${p.confiance}` }, `confiance ${CONFIANCES[p.confiance] || p.confiance}`),
      h('span', { class: 'meta' }, ` ${p.rangees.map((r) => `R?${r}`).join(', ')} · ${STATUTS[st]}${a.statuts?.[i]?.par ? ` (${a.statuts[i].par})` : ''}`),
      h('span', { class: 'opus-boutons' },
        h('button', { disabled: st === 'retenue', onclick: () => fixerStatut('retenue') }, 'Retenir'),
        h('button', { disabled: st === 'rejetee', onclick: () => fixerStatut('rejetee') }, 'Rejeter'),
        st !== 'ouverte' ? h('button', { onclick: () => fixerStatut('ouverte') }, 'Rouvrir') : null)),
    h('p', { class: 'grec opus-texte' }, p.texte.split('|').map((l, k) => [k ? h('br') : null, l.trim()])),
    h('p', { class: 'grec opus-decoupage' }, p.decoupage),
    h('p', {}, p.sens),
    p.lettres.length ? h('div', { class: 'opus-lettres' }, h('strong', {}, 'Lettres supposées : '),
      p.lettres.map((x) => {
        if (!x.lettre) return h('span', { class: 'opus-lettre', title: nomSigneId(c, x.signe) }, `${nomSigneId(c, x.signe)} `, h('em', {}, 'fondu avec le signe précédent'));
        const e = etatLettre(c, x.signe, x.lettre);
        return h('span', { class: `opus-lettre et-${e}`, title: nomSigneId(c, x.signe) },
          h('span', { class: 'grec' }, x.lettre), ` ${nomSigneId(c, x.signe)} `,
          h('em', {}, { nouvelle: 'nouveau candidat', exclue: 'contredit une exclusion', probable: 'probable', possible: 'possible', inconnu: '?' }[e]),
          e === 'nouvelle' ? h('button', { class: 'lien', onclick: () => ajouterLettre(x.signe, x.lettre) }, ' ajouter') : null);
      })) : null,
    p.attestations.length ? h('ul', { class: 'opus-attestations' }, p.attestations.map((x) => h('li', {}, h('strong', {}, x.reference), x.note ? ` — ${x.note}` : ''))) : null,
    p.objections ? h('p', { class: 'opus-objections' }, h('strong', {}, 'Objections : '), p.objections) : null,
    p.contestations.length ? h('div', { class: 'opus-contestations' }, h('strong', {}, 'Lectures contestées :'),
      h('ul', {}, p.contestations.map((x) => h('li', {},
        `${nomSigneId(c, x.signe)} : `, h('span', { class: 'grec' }, x.lecture), ` — ${x.raison} `,
        etatLettre(c, x.signe, x.lecture) === 'nouvelle' ? h('button', { class: 'lien', onclick: () => ajouterLettre(x.signe, x.lecture, x.raison) }, 'ajouter comme candidat possible') : null)))) : null,
    h('div', { class: 'opus-actions' },
      h('button', { onclick: utiliserRestitution }, 'Reporter comme restitution des rangées')));
}
