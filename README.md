# vesuvius-lectiones

Atelier web local de déchiffrement d'un papyrus d'Herculanum (PHerc0358, site B, surface WL) :

- registre des **hypothèses de lettres**, signe par signe, rattachées aux images qui les appuient ou les contredisent ;
- **propositions de mots** demandées à Claude Opus 5.5 à partir des lettres établies et incertaines *(à venir)* ;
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

- **Transcription** : une rangée par ligne, alignée sur la **fin de ligne** (connue). Chaque signe affiche sa position depuis la fin (`fin −1` = dernière lettre). Une lacune de longueur incertaine à droite donne une fourchette (`fin −3 à −6`). On ajoute les signes par la gauche, ou avant/après un signe depuis son panneau.
- **Signe** : statut de Leyde (sûre / douteuse / trace), lectures possibles classées (la première non écartée est retenue), chacune avec son argument ; une lecture écartée garde sa raison. Saisie grecque directe ou par translittération (`q` = Θ, `c` = Ξ, `y` = Ψ, `w` = Ω, `j` = Ϲ).
- **Images et preuves** : ajouter des images PNG/JPEG/WebP, renseigner leurs métadonnées (volume, résolution, surface, encre, aplanissement, tifxyz), puis **glisser sur l'image** pour cadrer un signe. Le cadre devient une preuve *pour*, *contre* ou *observation*, avec une note de qualité. Le panneau du signe montre toutes ses découpes, de la meilleure image à la moins bonne.
- **Restitution par rangée** : sous le titre de chaque rangée, une restitution en Leyde (`[ ]` pour les lettres suppléées, bouton « point souscrit »), son statut (proposée, retenue, écartée) et sa justification.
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
data/images/<id>.json    métadonnées d'une image (le fichier est dans images/, via LFS)
data/signes/<id>.json    signe ou lacune : rangée, ordre, statut, lectures, mesures
data/preuves/<id>.json   cadre (fractions de l'image), signe, sens, lettre visée, qualité
data/rangees/r-<n>.json  restitution d'une rangée, statut, justification
data/projet/projet.json  titre, sigle et présentation de l'édition
```

L'historique d'un signe (panneau → « Historique Git ») vient de `git log` sur son fichier.

Données de départ : l'image d'examen WL « zone entière » avec les sept signes mesurés (a–g) dans sa légende, sans lecture, et une lacune non estimée entre le dernier signe placé et la fin de chaque rangée.
