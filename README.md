# vesuvius-lectiones

Atelier web local de déchiffrement d'un papyrus d'Herculanum (PHerc0358, site B, surface WL) :

- registre des **hypothèses de lettres**, signe par signe, rattachées aux images qui les appuient ou les contredisent ;
- **propositions de mots** demandées à Claude Opus 5.5 à partir des lettres établies et incertaines, sur l'abonnement Claude de chacun ;
- **rendu final** organisé : texte selon Leyde, apparat, justification de chaque lecture ; exports PDF, HTML, EpiDoc/TEI et LaTeX.

Cadrage : [`docs/cahier-des-charges.md`](docs/cahier-des-charges.md).

## Lancer

Prérequis : Python 3.9+ (aucune dépendance), Git et [Git LFS](https://git-lfs.com).

```bash
git clone https://github.com/jderet/vesuvius-lectiones.git
cd vesuvius-lectiones
git lfs install
python3 serveur.py
```

Puis ouvrir l'adresse affichée (par défaut <http://127.0.0.1:8358>). Votre nom d'auteur est celui de `git config user.name`.

Choisir un autre port :

```bash
python3 serveur.py 9000
```

On peut aussi écrire `--port 9000`, ou fixer la variable `LECTIONES_PORT=9000`. Avec `0`, le système choisit un port libre. Si le port est déjà pris, le serveur le dit et propose le suivant.

## Utilisation

- **Transcription** : une rangée par ligne, alignée sur la **fin de ligne** (connue). Chaque signe affiche sa position depuis la fin (`fin −1` = dernière lettre). Une lacune de longueur incertaine à droite donne une fourchette (`fin −3 à −6`). On ajoute les signes par la gauche, ou avant/après un signe depuis son panneau. Un signe peut valoir une lettre ou deux : un candidat entre parenthèses, `(ΛΙ)`, compte pour deux lettres (bouton « ( ) deux lettres »), et la position des signes à gauche devient une fourchette (`fin −3 à −4`). Inversement, deux signes voisins peuvent n'être qu'une seule lettre : dans le panneau du signe de gauche, cocher « Une seule lettre avec le signe de droite ? » et indiquer les lettres possibles ; un lien ⁀ relie les deux tuiles et les positions à gauche deviennent des fourchettes.
- **Signe** : statut de Leyde (sûre / douteuse / trace) et **candidats**, chacun avec un avis — **probable**, **possible** ou **exclu** — et son argument (le motif pour une exclusion). On saisit plusieurs lettres d'un coup (`ΝΗ`) puis on clique Probable, Possible ou Exclure. Les probables passent en tête ; le premier candidat non exclu est la lecture retenue, sauf pour une trace illisible, qui n'a pas de lecture retenue mais garde ses candidats et ses exclusions. Saisie grecque directe ou par translittération (`q` = Θ, `c` = Ξ, `y` = Ψ, `w` = Ω, `j` = Ϲ).
  Dans la Transcription, la tuile montre les candidats (probables en gras) et les exclus (`≠ΛΔ`). L'Édition les reprend dans l'apparat (« trace : probablement Ν ou Η ; peut-être Μ ; Λ exclu (motif) ») ; en TEI, les candidats sont des `<rdg cert="medium|low">` et les exclus des `<rdg type="exclu">`.
- **Images et preuves** : ajouter des images PNG/JPEG/WebP et renseigner leurs métadonnées (volume, résolution, surface, encre, aplanissement, tifxyz). Ensuite, sur chaque image :
  1. **Tracer l'échelle** : cliquer les deux bouts de la barre de 1 cm (longueur modifiable). Sans barre, une échelle provisoire est déduite de la hauteur des cadres : l'ordre des lettres est juste, mais les mm et les lacunes sont approximatifs (marqués ≈).
  2. **Tracer une ligne** : soit cliquer **autour de la rangée** (un clic sur le premier point ferme le contour ; son **bord droit est la fin de ligne**), soit cliquer le long du pied des lettres, de gauche à droite (le **dernier point est la fin de ligne**). Entrée ou double-clic pour terminer, Retour arrière pour effacer un point, Échap pour annuler. On donne ensuite le numéro de rangée. Cliquer sur l'étiquette `R?n ‖` permet de renuméroter ou de supprimer la ligne.
  3. **Cadrer une lettre** : glisser autour d'elle. Le cadre est rattaché au contour qui le contient (ou à la ligne la plus proche) et l'outil calcule sa distance à la fin de ligne, en mm. Il propose le signe déjà placé à la même distance (lu sur une autre image), sinon un nouveau signe. On tape la ou les lettres probables (`?` = non lue, `.` = trace, `.ΝΗ` = trace avec deux probables), éventuellement d'autres candidats possibles et des exclus (motif : le commentaire), on choisit le statut, puis Entrée.

  La lettre tapée devient une lecture du signe ; si une autre image donnait une autre lettre, les deux deviennent des lectures concurrentes. La qualité et le commentaire du cadre restent modifiables (cliquer deux fois sur le cadre).
- **Transcription automatique** : les signes cadrés se rangent d'eux-mêmes dans leur rangée, par distance à la fin de ligne (moyenne de leurs cadres). Les espaces vides deviennent des **lacunes automatiques** (marquées « auto »), entre deux signes et avant la fin de ligne : largeur de l'espace ÷ pas moyen d'une lettre (largeur moyenne + 20 %), avec une fourchette de ±20 %. Modifier une lacune automatique la fige ; supprimer une lacune automatique la masque (elle n'est plus recréée ; un lien dans le titre de la rangée permet de la rétablir). Les signes ajoutés à la main dans la Transcription ne sont pas pris en compte dans ce calcul. L'outil **Marquer une lacune** (vue Images) trace un cadre sur l'espace perdu d'une ligne : la lacune est placée d'après sa distance à la fin de ligne, son nombre de lettres estimé d'après sa largeur, et elle remplace les lacunes automatiques qu'elle recouvre.
- **Restitution par rangée** : sous le titre de chaque rangée, une restitution en Leyde (`[ ]` pour les lettres suppléées, bouton « point souscrit »), son statut (proposée, retenue, écartée) et sa justification.
- **Opus 5.5** : propositions de mots par Claude Opus 5.5.
  - **Prérequis (une fois par membre)** : installer Claude Code (`curl -fsSL https://claude.ai/install.sh | bash`) puis se connecter avec son compte Claude Pro ou Max : `claude auth login`. L'atelier appelle `claude -p` sur cet abonnement ; une clé d'API éventuellement présente dans l'environnement est ignorée. L'onglet indique si la connexion est faite. Autre emplacement de la CLI : variable `LECTIONES_CLAUDE`.
  - On choisit les rangées, une consigne facultative et l'effort. L'atelier envoie la description de chaque signe (lecture, candidats probables et possibles, exclus avec motif, position depuis la fin de ligne, lacunes), une bande d'image par rangée et la meilleure découpe de chaque signe douteux (30 images au plus). Opus répond en JSON structuré : restitutions classées, découpage en mots, sens, confiance, lettres supposées, attestations (« à vérifier » quand il n'est pas sûr), objections et lectures contestées.
  - **Sans CLI, depuis l'application de bureau** : « Télécharger le paquet pour Claude Code » produit un ZIP (`CLAUDE.md` avec le rôle et les règles, `prompt.md`, `images/`, `schema.json`, `LISEZ-MOI.md`). On le décompresse, on ouvre le dossier dans une session Claude Code de l'application (modèle Opus 5.5) et on envoie « Fais la tâche décrite dans CLAUDE.md. ». Claude écrit `reponse.json`, que l'on importe dans l'appel resté « en attente » (fichier ou texte collé).
  - Chaque appel est conservé dans `data/propositions/` (texte envoyé, réponse, durée). On peut retenir, rejeter ou rouvrir chaque proposition, ajouter une lettre supposée ou contestée comme candidat possible du signe, et reporter la proposition comme restitution des rangées (statut « proposée »). L'Édition reprend les propositions retenues ou à examiner.
- **Édition** : le rendu final, construit à partir des données à chaque ouverture :
  - en-tête (titre, contributeurs, commit des données, bilan des signes) ;
  - texte diplomatique aligné sur la fin de ligne, avec la restitution en regard ;
  - apparat critique (lectures concurrentes, lectures exclues et motif) ;
  - justification signe par signe : lectures et arguments, mesures, découpes de chaque preuve ;
  - signes encore sans lecture, et sources (métadonnées complètes des images citées).

  Exports : **Imprimer / PDF** ; **HTML autonome** (découpes intégrées) ; **EpiDoc / TEI** (valide contre le schéma EpiDoc : `<unclear>`, `<choice>`, `<gap>`, `<supplied>`, apparat en `<app>`, cadres en `<zone>` reliés par `@facs`) ; **LaTeX** (à compiler avec XeLaTeX). Le titre et la présentation se règlent en haut de la page.
- **Enregistrer / synchroniser** : commit des données, puis `pull --rebase` et `push`. En cas de conflit, il faut le résoudre dans un terminal.

## Données

Un fichier JSON par objet, pour que Git fusionne facilement :

```
data/images/<id>.json    métadonnées, taille en pixels et échelle d'une image (fichier dans images/, via LFS)
data/signes/<id>.json    signe ou lacune : rangée, ordre, statut, lectures, mesures
data/preuves/<id>.json   cadre (fractions de l'image), signe, sens, lettre visée, qualité
data/rangees/r-<n>.json  restitution d'une rangée, statut, justification
data/projet/projet.json  titre, sigle et présentation de l'édition
data/lignes/<id>.json    ligne tracée sur une image : rangée, points (le dernier = fin de ligne)
data/propositions/<id>.json  appel à Opus 5.5 : texte envoyé, réponse, décisions de l'équipe
```

L'historique d'un signe (panneau → « Historique Git ») vient de `git log` sur son fichier.

Données de départ : l'image d'examen WL « zone entière » avec les sept signes mesurés (a–g) dans sa légende, sans lecture, à rattacher aux lignes une fois celles-ci tracées.
