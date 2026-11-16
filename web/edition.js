// Rendu final : texte selon Leyde, apparat critique, justification de chaque lecture,
// sources ; exports PDF (impression), HTML autonome, EpiDoc/TEI et LaTeX.

const PROJET_DEFAUT = {
  id: 'projet',
  titre: 'PHerc. 0358 — site B, surface WL',
  sous_titre: 'Édition de travail des rangées lues sur les images d\'examen',
  sigle: 'PHerc. 0358',
  resume: '',
};

const fr = (n) => (n == null || n === '' ? '' : String(n).replace('.', ','));
const ligne = (r) => `R?${r}`;

// ---------- données de l'édition ----------
export function donnees(c) {
  const { E } = c;
  const projet = { ...PROJET_DEFAUT, ...(E.projet.find((p) => p.id === 'projet') || {}) };
  const lignes = c.rangees()
    .map((r) => ({ r, items: c.signesDe(r), rest: c.rangeeObj(r) }))
    .filter((l) => l.items.length || l.rest?.restitution);
  const signes = lignes.flatMap((l) => l.items.filter((s) => s.type !== 'lacune'));
  const auteurs = new Set();
  const noter = (a) => { if (a && a !== 'import initial') auteurs.add(a); };
  for (const s of E.signes) { noter(s.cree_par); noter(s.modifie_par); (s.alternatives || []).forEach((a) => noter(a.auteur)); }
  for (const p of E.preuves) noter(p.auteur);
  for (const r of E.rangees) noter(r.modifie_par);
  const idsImages = new Set(E.preuves.filter((p) => signes.some((s) => s.id === p.signe)).map((p) => p.image));
  return {
    projet,
    lignes,
    signes,
    auteurs: [...auteurs].sort(),
    images: E.images.filter((im) => idsImages.has(im.id)),
    stats: {
      signes: signes.length,
      sures: signes.filter((s) => s.statut === 'sure' && c.retenue(s)).length,
      douteuses: signes.filter((s) => s.statut === 'pointee' && c.retenue(s)).length,
      traces: signes.filter((s) => s.statut === 'trace').length,
      aLire: signes.filter((s) => s.statut !== 'trace' && !c.retenue(s)).length,
    },
    date: new Date(),
  };
}

// Candidats d'un signe. Une trace illisible n'a pas de lecture retenue, mais peut avoir
// des candidats probables ou possibles et des exclusions. « possibles » regroupe tous les
// candidats non retenus et non exclus, probables en tête.
const estProbable = (a) => a.avis === 'probable' && !a.ecartee;
const roleDe = (a) => (a.ecartee ? 'exclue' : estProbable(a) ? 'probable' : 'possible');
const ROLES = { retenue: 'retenue', probable: 'probable', possible: 'possible', exclue: 'exclue' };

function alternativesDe(c, s) {
  const alts = s.alternatives || [];
  const ret = s.statut === 'trace' ? null : c.retenue(s);
  const autres = alts.filter((a) => !a.ecartee && a !== ret);
  return {
    ret,
    possibles: [...autres.filter(estProbable), ...autres.filter((a) => !estProbable(a))],
    ecartees: alts.filter((a) => a.ecartee),
  };
}

const lieu = (c, s) => `${c.positionTexte(s)}${s.etiquette ? ` (${s.etiquette})` : ''}`;

// Entrée d'apparat d'un signe, ou null s'il n'y a rien à signaler.
function entreeApparat(c, s) {
  const { ret, possibles, ecartees } = alternativesDe(c, s);
  const fusion = c.fusionPossible(s) ? { avec: c.leyde(c.voisinDroit(s)), lettres: s.fusion.lettres || '' } : null;
  if (!possibles.length && !ecartees.length && !fusion) return null;
  return {
    fusion,
    lieu: lieu(c, s),
    lemme: s.statut === 'trace' ? 'trace' : c.leyde(s),
    probables: possibles.filter(estProbable).map((a) => a.lettre),
    possibles: possibles.filter((a) => !estProbable(a)).map((a) => a.lettre),
    ecartees: ecartees.map((a) => ({ lettre: a.lettre, raison: a.raison })),
    retenue: ret?.lettre,
  };
}

function texteApparat(e) {
  let t = `${e.lemme}`;
  const ou = e.lemme === 'trace' ? '' : 'ou ';
  const parties = [];
  if (e.probables.length) parties.push(`${ou}probablement ${e.probables.join(' ou ')}`);
  if (e.possibles.length) parties.push(`${ou}peut-être ${e.possibles.join(' ou ')}`);
  if (parties.length) t += ` : ${parties.join(' ; ')}`;
  if (e.ecartees.length) t += ` ; ${e.ecartees.map((x) => `${x.lettre} exclu${x.raison ? ` (${x.raison})` : ''}`).join(' ; ')}`;
  if (e.fusion) t += ` ; avec ${e.fusion.avec}, peut-être une seule lettre${e.fusion.lettres ? ` (${[...e.fusion.lettres].join(' ou ')})` : ''}`;
  return t;
}

const META_IMAGE = [
  ['volume', 'Volume'], ['resolution_um', 'Résolution (µm)'], ['site', 'Site'], ['surface', 'Surface'],
  ['encre_modele', 'Modèle d\'encre'], ['encre_parametres', 'Paramètres d\'encre'], ['aplanissement', 'Aplanissement'],
  ['tifxyz', 'Surface tifxyz'], ['notes', 'Notes'],
];

// ---------- vue ----------
export function vueEdition(c) {
  const { h } = c;
  const d = donnees(c);
  const page = h('article', { class: 'edition' }, rendre(c, d));
  window.lectionesExports = { tei: () => exporterTEI(c, donnees(c)), latex: () => exporterLaTeX(c, donnees(c)) };
  return h('section', { class: 'vue-edition' }, barre(c, d, page), page);
}

function barre(c, d, page) {
  const { h } = c;
  const p = d.projet;
  const maj = (k) => async (e) => { p[k] = e.target.value; await c.sauver('projet', p); };
  const date = d.date.toISOString().slice(0, 10);
  const base = `${(p.sigle || 'edition').replace(/[^A-Za-z0-9]+/g, '')}_edition_${date}`;
  return h('div', { class: 'barre-edition sans-impression' },
    h('div', { class: 'boutons-export' },
      h('button', { class: 'primaire', onclick: () => window.print() }, 'Imprimer / PDF'),
      h('button', { onclick: () => telecharger(`${base}.html`, htmlAutonome(page, p.titre), 'text/html') }, 'HTML autonome'),
      h('button', { onclick: async () => telecharger(`${base}.xml`, await exporterTEI(c, donnees(c)), 'application/xml') }, 'EpiDoc / TEI'),
      h('button', { onclick: () => telecharger(`${base}.tex`, exporterLaTeX(c, donnees(c)), 'application/x-tex') }, 'LaTeX')),
    h('details', {},
      h('summary', {}, 'Titre et présentation de l\'édition'),
      h('div', { class: 'grille2' },
        c.champ('Titre', h('input', { value: p.titre, onchange: maj('titre') })),
        c.champ('Sigle', h('input', { value: p.sigle, onchange: maj('sigle') }))),
      c.champ('Sous-titre', h('input', { value: p.sous_titre, onchange: maj('sous_titre') })),
      c.champ('Présentation (méthode, état de la lecture)', h('textarea', { rows: 4, value: p.resume, onchange: maj('resume') }))));
}

function rendre(c, d) {
  const { h } = c;
  const p = d.projet;
  const st = d.stats;
  const apparat = d.lignes.map((l) => ({ r: l.r, entrees: l.items.filter((s) => s.type !== 'lacune').map((s) => entreeApparat(c, s)).filter(Boolean) }))
    .filter((l) => l.entrees.length);
  const restitutions = d.lignes.filter((l) => l.rest?.restitution);
  const aLire = d.signes.filter((s) => s.statut !== 'trace' && !c.retenue(s));
  const aller = (id) => () => document.getElementById(`sig-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return [
    h('header', { class: 'ed-tete' },
      h('h1', {}, p.titre),
      p.sous_titre ? h('p', { class: 'ed-sous-titre' }, p.sous_titre) : null,
      h('p', { class: 'ed-meta' },
        `État au ${d.date.toLocaleDateString('fr-FR', { dateStyle: 'long' })}`,
        d.auteurs.length ? ` · lectures de ${d.auteurs.join(', ')}` : '',
        c.E.commit ? ` · données du commit ${c.E.commit}${c.E.modifie ? ' (avec des modifications non enregistrées)' : ''}` : ''),
      h('p', { class: 'ed-meta' },
        `${st.signes} signes : ${st.sures} sûrs, ${st.douteuses} douteux, ${st.traces} traces illisibles, ${st.aLire} encore sans lecture.`),
      p.resume ? h('p', { class: 'ed-resume' }, p.resume) : null),

    h('section', {},
      h('h2', {}, 'Texte'),
      h('p', { class: 'ed-note' }, 'Lignes alignées sur la fin de ligne, connue. Conventions de Leyde : lettre pointée = lecture douteuse ; « . » = trace illisible ; [ c. n ] = lacune de n lettres environ.'),
      h('table', { class: 'ed-texte' },
        h('thead', {}, h('tr', {}, h('th'), h('th', {}, 'Transcription diplomatique'), restitutions.length ? h('th', {}, 'Restitution') : null)),
        h('tbody', {}, d.lignes.map((l) => h('tr', {},
          h('td', { class: 'num' }, ligne(l.r)),
          h('td', { class: 'grec diplo' }, l.items.map((s) => s.type === 'lacune'
            ? h('span', { class: 'lac' }, c.lacuneTexte(s))
            : h('span', { class: `sig statut-${s.statut}`, title: lieu(c, s), onclick: aller(s.id) }, c.leyde(s)))),
          restitutions.length ? h('td', { class: 'grec resti' }, l.rest?.restitution || '',
            l.rest?.restitution && l.rest.statut !== 'retenue' ? h('span', { class: 'ed-statut' }, ` (${c.STATUTS_RESTITUTION[l.rest.statut] || ''})`) : null) : null))))),

    h('section', {},
      h('h2', {}, 'Apparat critique'),
      apparat.length
        ? h('div', { class: 'apparat' }, apparat.map((l) => h('p', {},
          h('strong', {}, ligne(l.r)), ' ',
          l.entrees.map((e, i) => [i ? h('span', { class: 'sep' }, ' | ') : null, h('span', { class: 'ed-lieu' }, e.lieu), ' ', h('span', { class: 'grec' }, texteApparat(e))]))))
        : h('p', { class: 'ed-note' }, 'Aucune lecture concurrente n\'est enregistrée.')),

    restitutions.length ? h('section', {},
      h('h2', {}, 'Restitutions'),
      restitutions.map((l) => h('div', { class: 'ed-resti' },
        h('p', {}, h('strong', {}, ligne(l.r)), ' ', h('span', { class: 'grec' }, l.rest.restitution), ` — ${c.STATUTS_RESTITUTION[l.rest.statut] || ''}`),
        l.rest.justification ? h('p', { class: 'ed-arg' }, l.rest.justification) : null))) : null,

    propositionsOpus(c).length ? h('section', {},
      h('h2', {}, 'Propositions d\'Opus 5.5'),
      h('p', { class: 'ed-note' }, 'Propositions de mots obtenues de Claude Opus 5.5 à partir des lectures ci-dessus, avec la décision de l\'équipe (les propositions rejetées ne sont pas reprises).'),
      propositionsOpus(c).map(({ a, p, i, st }) => h('div', { class: 'ed-resti' },
        h('p', {}, h('strong', {}, p.rangees.map((r) => ligne(r)).join(', ')), ' ', h('span', { class: 'grec' }, p.texte),
          h('span', { class: 'ed-statut' }, ` — ${st === 'retenue' ? 'retenue' : 'à examiner'}, confiance ${p.confiance}, appel du ${new Date(a.date).toLocaleDateString('fr-FR')} (${a.auteur})`)),
        h('p', { class: 'ed-arg' }, h('span', { class: 'grec' }, p.decoupage), ` : ${p.sens}`),
        p.attestations.length ? h('p', { class: 'ed-arg' }, `Attestations : ${p.attestations.map((x) => x.reference).join(' ; ')}.`) : null,
        p.objections ? h('p', { class: 'ed-arg' }, `Objections : ${p.objections}`) : null))) : null,

    h('section', {},
      h('h2', {}, 'Justification des lectures'),
      d.lignes.map((l) => h('div', { class: 'ed-ligne' },
        h('h3', {}, `Rangée ${ligne(l.r)}`),
        l.items.map((s) => (s.type === 'lacune' ? ficheLacune(c, s) : ficheSigne(c, s)))))),

    aLire.length ? h('section', {},
      h('h2', {}, 'Signes encore sans lecture'),
      h('p', {}, aLire.map((s) => `${ligne(s.rangee)} ${lieu(c, s)}`).join(' ; '), '.')) : null,

    h('section', {},
      h('h2', {}, 'Sources : images d\'examen citées'),
      d.images.length ? d.images.map((im) => h('div', { class: 'ed-source', id: `img-${im.id}` },
        h('h3', {}, im.titre || im.fichier),
        h('dl', {}, META_IMAGE.filter(([k]) => im[k]).map(([k, lib]) => [h('dt', {}, lib), h('dd', {}, k === 'resolution_um' ? `${im[k]} µm` : im[k])]),
          h('dt', {}, 'Fichier'), h('dd', {}, im.fichier)))) : h('p', { class: 'ed-note' }, 'Aucune image citée.')),

    h('footer', { class: 'ed-pied' }, `Produit avec vesuvius-lectiones le ${d.date.toLocaleString('fr-FR')}.`),
  ];
}

function propositionsOpus(c) {
  return (c.E.propositions || [])
    .flatMap((a) => (a.reponse?.propositions || []).map((p, i) => ({ a, p, i, st: a.statuts?.[i]?.statut || 'ouverte' })))
    .filter((x) => x.st !== 'rejetee')
    .sort((x, y) => (x.st === 'retenue' ? 0 : 1) - (y.st === 'retenue' ? 0 : 1) || (y.a.date || '').localeCompare(x.a.date || ''));
}

function ficheLacune(c, s) {
  const { h } = c;
  const l = s.lacune || {};
  return h('div', { class: 'ed-fiche lacune' },
    h('p', {}, h('strong', {}, c.lacuneTexte(s)), ` ${c.positionTexte(s).replace('fin', 'occupe fin')}`,
      l.largeur_mm ? ` · ${fr(l.largeur_mm)} mm` : '',
      l.note ? h('span', { class: 'ed-arg' }, ` — ${l.note}`) : null));
}

function ficheSigne(c, s) {
  const { h } = c;
  const { ret, possibles, ecartees } = alternativesDe(c, s);
  const ps = c.preuvesDe(s.id);
  const m = s.mesures || {};
  const mesures = [m.hauteur_mm && `h. ${fr(m.hauteur_mm)} mm`, m.largeur_mm && `l. ${fr(m.largeur_mm)} mm`].filter(Boolean).join(', ');
  const alt = (a, classe) => h('li', { class: classe },
    h('span', { class: 'grec lettre' }, a.lettre), ' ', h('span', { class: 'ed-role' }, ROLES[classe]), ' ',
    a.argument ? a.argument : h('em', {}, 'sans argument'),
    h('span', { class: 'ed-qui' }, ` — ${a.auteur || '?'}`),
    a.ecartee ? h('div', { class: 'ed-exclu' }, `Exclu${a.ecartee_par ? ` par ${a.ecartee_par}` : ''} : ${a.raison || 'sans raison'}`) : null);
  return h('div', { class: 'ed-fiche', id: `sig-${s.id}` },
    h('div', { class: 'ed-fiche-tete' },
      h('span', { class: 'grec ed-glyphe' }, c.leyde(s)),
      h('div', {},
        h('strong', {}, `${ligne(s.rangee)}, ${lieu(c, s)}`),
        h('div', { class: 'ed-qui' }, [
          s.statut === 'trace' ? 'trace illisible' : ret ? `${c.STATUTS[s.statut]}` : 'sans lecture',
          s.fin_mm != null ? `${fr(s.fin_mm)} mm de la fin de ligne` : '', mesures, `${ps.length} preuve(s)`].filter(Boolean).join(' · ')))),
    c.fusionPossible(s) ? h('p', { class: 'ed-qui' }, `Avec le signe suivant (${c.leyde(c.voisinDroit(s))}), peut-être une seule lettre${s.fusion.lettres ? ` : ${[...s.fusion.lettres].join(' ou ')}` : ''}${s.fusion.note ? `. ${s.fusion.note}` : ''}`) : null,
    ret || possibles.length || ecartees.length ? h('ol', { class: 'ed-alts' },
      ret ? alt(ret, 'retenue') : null,
      possibles.map((a) => alt(a, roleDe(a))),
      ecartees.map((a) => alt(a, 'exclue'))) : null,
    s.notes ? h('p', { class: 'ed-arg' }, s.notes) : null,
    ps.length ? h('div', { class: 'ed-preuves' }, ps.map((p) => {
      const im = c.image(p.image);
      return h('figure', { class: `sens-${p.sens}` },
        c.vignette(p, 200, 140),
        h('figcaption', {},
          h('strong', {}, `${c.SENS[p.sens]}`, p.lettre ? [' ', h('span', { class: 'grec' }, p.lettre)] : null),
          ` · qualité ${p.qualite ?? '?'}/5`, h('br'),
          h('span', { class: 'ed-qui' }, im ? im.titre || im.fichier : 'image retirée'),
          p.commentaire ? h('div', {}, p.commentaire) : null));
    })) : null);
}

// ---------- exports ----------
function telecharger(nom, contenu, type) {
  const url = URL.createObjectURL(new Blob([contenu], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url; a.download = nom;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function htmlAutonome(page, titre) {
  const copie = page.cloneNode(true);
  const originaux = page.querySelectorAll('canvas');
  copie.querySelectorAll('canvas').forEach((cv, i) => {
    const img = document.createElement('img');
    try { img.src = originaux[i].toDataURL('image/png'); } catch { /* image non chargée */ }
    img.className = 'vignette';
    cv.replaceWith(img);
  });
  const css = [...document.styleSheets].flatMap((f) => { try { return [...f.cssRules].map((r) => r.cssText); } catch { return []; } }).join('\n');
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!doctype html>\n<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(titre)}</title>\n<style>${css}\nbody{display:block;height:auto}</style></head>\n<body class="autonome">${copie.outerHTML}</body></html>\n`;
}

const xml = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function leydeVersTEI(t, POINT) {
  const ch = [...t];
  let out = '', ouvert = false;
  for (let i = 0; i < ch.length; i++) {
    if (ch[i] === '[') { if (!ouvert) out += '<supplied reason="lost">'; ouvert = true; continue; }
    if (ch[i] === ']') { if (ouvert) out += '</supplied>'; ouvert = false; continue; }
    if (ch[i + 1] === POINT) { out += `<unclear>${xml(ch[i])}</unclear>`; i++; continue; }
    out += xml(ch[i]);
  }
  return out + (ouvert ? '</supplied>' : '');
}

function signeTEI(c, s) {
  const id = `xml:id="${s.id}"`;
  const facs = c.preuvesDe(s.id).filter((p) => p.sens !== 'contre').map((p) => `#z-${p.id}`).join(' ');
  const f = facs ? ` facs="${facs}"` : '';
  if (s.type === 'lacune') {
    const l = s.lacune || {};
    if (l.min == null && l.max == null) return `<gap ${id} reason="lost" extent="unknown" unit="character"/>`;
    if (l.min === l.max || l.max == null) return `<gap ${id} reason="lost" quantity="${l.min}" unit="character" precision="low"/>`;
    if (l.min == null) return `<gap ${id} reason="lost" atMost="${l.max}" unit="character"/>`;
    return `<gap ${id} reason="lost" atLeast="${l.min}" atMost="${l.max}" unit="character"/>`;
  }
  const { ret, possibles } = alternativesDe(c, s);
  if (s.statut === 'trace' || !ret) return `<gap ${id}${f} reason="illegible" quantity="1" unit="character"/>`;
  if (s.statut === 'sure') return `<seg ${id}${f}>${xml(ret.lettre)}</seg>`;
  if (!possibles.length) return `<unclear ${id}${f}>${xml(ret.lettre)}</unclear>`;
  return `<choice ${id}${f}>${[ret, ...possibles].map((a) => `<unclear>${xml(a.lettre)}</unclear>`).join('')}</choice>`;
}

export async function exporterTEI(c, d) {
  const dims = {};
  for (const im of d.images) {
    try { const el = await c.chargerImage('/' + im.fichier); dims[im.id] = [el.naturalWidth, el.naturalHeight]; } catch { /* ignorée */ }
  }
  const p = d.projet;
  const n = (k) => '\n' + '  '.repeat(k);
  let t = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-model href="https://epidoc.stoa.org/schema/latest/tei-epidoc.rng" schematypens="http://relaxng.org/ns/structure/1.0"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0" xml:lang="fr">
  <teiHeader>
    <fileDesc>
      <titleStmt>
        <title>${xml(p.titre)}</title>${d.auteurs.map((a) => `${n(4)}<respStmt><resp>lecture</resp><persName>${xml(a)}</persName></respStmt>`).join('')}
      </titleStmt>
      <publicationStmt>
        <authority>Édition de travail non publiée, produite avec vesuvius-lectiones</authority>
        <date when="${d.date.toISOString().slice(0, 10)}"/>${c.E.commit ? `${n(4)}<idno type="commit">${xml(c.E.commit)}</idno>` : ''}
      </publicationStmt>
      <sourceDesc>
        <msDesc>
          <msIdentifier><idno type="invNo">${xml(p.sigle)}</idno></msIdentifier>
        </msDesc>
      </sourceDesc>
    </fileDesc>
    <encodingDesc>
      <p>Transcription diplomatique signe par signe. Une lettre douteuse est encodée par &lt;unclear&gt; ; des lectures concurrentes non exclues par &lt;choice&gt;, la première étant retenue. @facs renvoie aux cadres des images d'examen qui appuient la lecture.</p>
    </encodingDesc>
  </teiHeader>`;
  if (d.images.length) t += `${n(1)}<facsimile>`;
  for (const im of d.images) {
    const [W, H] = dims[im.id] || [null, null];
    const meta = META_IMAGE.filter(([k]) => im[k]).map(([k, lib]) => `${lib} : ${im[k]}`).join(' ; ');
    t += `${n(2)}<surface xml:id="img-${im.id}"${W ? ` ulx="0" uly="0" lrx="${W}" lry="${H}"` : ''}>`;
    t += `${n(3)}<graphic url="${xml(im.fichier)}"${W ? ` width="${W}px" height="${H}px"` : ''}/>`;
    t += `${n(3)}<desc>${xml(im.titre || '')}${meta ? ` — ${xml(meta)}` : ''}</desc>`;
    for (const pr of c.E.preuves.filter((x) => x.image === im.id && d.signes.some((s) => s.id === x.signe))) {
      const k = pr.cadre;
      const coords = W ? ` ulx="${Math.round(k.x * W)}" uly="${Math.round(k.y * H)}" lrx="${Math.round((k.x + k.l) * W)}" lry="${Math.round((k.y + k.h) * H)}"` : '';
      t += `${n(3)}<zone xml:id="z-${pr.id}"${coords} corresp="#${pr.signe}"/>`;
    }
    t += `${n(2)}</surface>`;
  }
  if (d.images.length) t += `${n(1)}</facsimile>`;
  t += `
  <text>
    <body>
      <div type="edition" subtype="diplomatic" xml:lang="grc">
        <ab>`;
  for (const l of d.lignes) t += `${n(5)}<lb n="${l.r}"/>${l.items.map((s) => signeTEI(c, s)).join('')}`;
  t += `
        </ab>
      </div>`;
  const rest = d.lignes.filter((l) => l.rest?.restitution);
  if (rest.length) {
    t += `${n(3)}<div type="edition" subtype="restitution" xml:lang="grc">${n(4)}<ab>`;
    for (const l of rest) t += `${n(5)}<lb n="${l.r}"/><seg ana="#statut-${l.rest.statut}">${leydeVersTEI(l.rest.restitution, c.POINT)}</seg>`;
    t += `${n(4)}</ab>${n(3)}</div>`;
  }
  const avecApparat = d.signes.filter((s) => entreeApparat(c, s));
  if (avecApparat.length) t += `${n(3)}<div type="apparatus">${n(4)}<listApp>`;
  for (const s of avecApparat) {
    const { ret, possibles, ecartees } = alternativesDe(c, s);
    t += `${n(5)}<app loc="${s.rangee}" from="#${s.id}">`;
    t += ret ? `<lem>${xml(ret.lettre)}</lem>` : '<lem><gap reason="illegible" quantity="1" unit="character"/></lem>';
    t += possibles.map((a) => `<rdg cert="${estProbable(a) ? 'medium' : 'low'}">${xml(a.lettre)}</rdg>`).join('');
    t += ecartees.map((a) => `<rdg type="exclu">${xml(a.lettre)}<note>${xml(a.raison || 'exclu')}</note></rdg>`).join('');
    t += '</app>';
  }
  if (avecApparat.length) t += `${n(4)}</listApp>${n(3)}</div>`;
  if (d.signes.length) t += `${n(3)}<div type="commentary">`;
  for (const s of d.signes) {
    const { ret, possibles, ecartees } = alternativesDe(c, s);
    const ps = c.preuvesDe(s.id);
    const parties = [`${xml(`${ligne(s.rangee)}, ${lieu(c, s)}`)}.`];
    for (const [a, role] of [[ret, 'retenue'], ...possibles.map((a) => [a, roleDe(a)]), ...ecartees.map((a) => [a, 'exclue'])]) {
      if (!a) continue;
      parties.push(`Lecture ${role} ${xml(a.lettre)} (${xml(a.auteur || '?')}) : ${xml(a.argument || 'sans argument')}${a.ecartee ? ` ; motif d'exclusion : ${xml(a.raison || '')}` : ''}.`);
    }
    if (!ret && !possibles.length && !ecartees.length) parties.push('Sans lecture.');
    if (s.notes) parties.push(xml(s.notes));
    if (ps.length) {
      parties.push(`Preuves : ${ps.map((p) => `<ref target="#z-${p.id}">${xml(c.SENS[p.sens])}${p.lettre ? ` ${xml(p.lettre)}` : ''}, qualité ${p.qualite ?? '?'}/5</ref>${p.commentaire ? ` (${xml(p.commentaire)})` : ''}`).join(' ; ')}.`);
    }
    t += `${n(4)}<p corresp="#${s.id}">${parties.join(' ')}</p>`;
  }
  if (d.signes.length) t += `${n(3)}</div>`;
  t += `
    </body>
  </text>
</TEI>
`;
  return t;
}

function tex(t) {
  return String(t ?? '')
    .replace(/\\/g, '\u0000')
    .replace(/([{}$&#%_])/g, '\\$1')
    .replace(/\^/g, '\\^{}').replace(/~/g, '\\~{}')
    .replace(/\u0000/g, '\\textbackslash{}')
    .replace(/(.)\u0323/gu, '\\d{$1}');
}

export function exporterLaTeX(c, d) {
  const p = d.projet;
  const L = [];
  L.push('% Compiler avec XeLaTeX (ou LuaLaTeX). Police : la première disponible parmi Libertinus, GFS Didot, Times New Roman.');
  L.push('\\documentclass[11pt,a4paper]{article}');
  L.push('\\usepackage{fontspec}', '\\IfFontExistsTF{Libertinus Serif}{\\setmainfont{Libertinus Serif}}{\\IfFontExistsTF{GFS Didot}{\\setmainfont{GFS Didot}}{\\setmainfont{Times New Roman}}}', '\\usepackage[french]{babel}', '\\frenchsetup{AutoSpacePunctuation=false}','\\usepackage[margin=2.5cm]{geometry}', '\\usepackage{array,longtable}');
  L.push(`\\title{${tex(p.titre)}${p.sous_titre ? `\\\\\\large ${tex(p.sous_titre)}` : ''}}`);
  L.push(`\\author{${d.auteurs.map(tex).join(' \\and ') || '—'}}`);
  L.push(`\\date{État au ${tex(d.date.toLocaleDateString('fr-FR', { dateStyle: 'long' }))}${c.E.commit ? ` (commit ${tex(c.E.commit)})` : ''}}`);
  L.push('\\begin{document}', '\\maketitle');
  if (p.resume) L.push(tex(p.resume), '');
  const st = d.stats;
  L.push(`${st.signes} signes : ${st.sures} sûrs, ${st.douteuses} douteux, ${st.traces} traces illisibles, ${st.aLire} encore sans lecture.`, '');
  const rest = d.lignes.filter((l) => l.rest?.restitution);
  L.push('\\section*{Texte}', 'Lignes alignées sur la fin de ligne. Lettre pointée : lecture douteuse ; « . » : trace illisible ; [ c.~n ] : lacune.', '');
  L.push(`\\begin{longtable}{l r${rest.length ? ' l' : ''}}`);
  L.push(`& \\textit{Transcription diplomatique}${rest.length ? ' & \\textit{Restitution}' : ''} \\\\`);
  for (const l of d.lignes) {
    L.push(`${tex(ligne(l.r))} & \\large ${tex(l.items.map((s) => c.leyde(s)).join(''))}${rest.length ? ` & \\large ${tex(l.rest?.restitution || '')}` : ''} \\\\`);
  }
  L.push('\\end{longtable}', '');
  L.push('\\section*{Apparat critique}');
  let vide = true;
  for (const l of d.lignes) {
    const es = l.items.filter((s) => s.type !== 'lacune').map((s) => entreeApparat(c, s)).filter(Boolean);
    if (!es.length) continue;
    vide = false;
    L.push(`\\noindent\\textbf{${tex(ligne(l.r))}} ${es.map((e) => `${tex(e.lieu)} ${tex(texteApparat(e))}`).join(' \\textbar{} ')}\\par`);
  }
  if (vide) L.push('Aucune lecture concurrente n\'est enregistrée.');
  L.push('');
  if (rest.length) {
    L.push('\\section*{Restitutions}');
    for (const l of rest) {
      L.push(`\\paragraph{${tex(ligne(l.r))}} ${tex(l.rest.restitution)} (${tex(c.STATUTS_RESTITUTION[l.rest.statut] || '')}). ${tex(l.rest.justification || '')}`, '');
    }
  }
  L.push('\\section*{Justification des lectures}');
  for (const s of d.signes) {
    const { ret, possibles, ecartees } = alternativesDe(c, s);
    L.push(`\\subsection*{${tex(`${ligne(s.rangee)}, ${lieu(c, s)}`)} : ${tex(c.leyde(s))}}`);
    const m = s.mesures || {};
    L.push(`${tex(s.statut === 'trace' ? 'Trace illisible' : ret ? c.STATUTS[s.statut] : 'Sans lecture')}${m.hauteur_mm ? `, h.~${fr(m.hauteur_mm)}~mm` : ''}${m.largeur_mm ? `, l.~${fr(m.largeur_mm)}~mm` : ''}.`);
    const alts = [[ret, 'Retenue'], ...possibles.map((a) => [a, estProbable(a) ? 'Probable' : 'Possible']), ...ecartees.map((a) => [a, 'Exclue'])].filter(([a]) => a);
    if (alts.length) {
      L.push('\\begin{itemize}');
      for (const [a, role] of alts) {
        L.push(`\\item ${role} : \\textbf{${tex(a.lettre)}} — ${tex(a.argument || 'sans argument')} (${tex(a.auteur || '?')})${a.ecartee ? `. \\textit{Motif :} ${tex(a.raison || '')}` : ''}`);
      }
      L.push('\\end{itemize}');
    }
    if (s.notes) L.push(tex(s.notes), '');
    const ps = c.preuvesDe(s.id);
    if (ps.length) {
      L.push('\\textit{Preuves :}', '\\begin{itemize}');
      for (const pr of ps) {
        const im = c.image(pr.image);
        L.push(`\\item ${tex(c.SENS[pr.sens])}${pr.lettre ? ` ${tex(pr.lettre)}` : ''}, qualité ${pr.qualite ?? '?'}/5, ${tex(im ? im.titre || im.fichier : 'image retirée')}${pr.commentaire ? ` : ${tex(pr.commentaire)}` : ''}`);
      }
      L.push('\\end{itemize}');
    }
    L.push('');
  }
  L.push('\\section*{Sources : images d\'examen citées}');
  for (const im of d.images) {
    L.push(`\\paragraph{${tex(im.titre || im.fichier)}}`);
    L.push(META_IMAGE.filter(([k]) => im[k]).map(([k, lib]) => `${tex(lib)} : ${tex(im[k])}`).join('. ') + '.', '');
  }
  L.push('\\end{document}', '');
  return L.join('\n');
}
