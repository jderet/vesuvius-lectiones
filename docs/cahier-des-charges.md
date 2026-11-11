# Cahier des charges — vesuvius-lectiones

Issu de l'entretien du 2026-11-11. Objet : PHerc0358, une zone de 4 rangées (R?1 à R?4) vue sur de nombreuses images d'examen de qualité inégale.

## Problèmes à résoudre

1. **Mémoire des lectures** : les hypothèses de lettres se perdent à mesure qu'arrivent de nouvelles images.
2. **Propositions de mots** : demander à Claude Opus 5.5 des restitutions à partir des lettres vues.
3. **Rendu final** : une édition organisée où chaque lecture est justifiée.

## Décisions

| Sujet | Décision |
|---|---|
| Utilisateurs | L'équipe. Chacun lance l'app **en local** ; les données sont des fichiers JSON lisibles, versionnés et fusionnés **par Git**. |
| Technique | Au plus simple : petit serveur Python local + page web. Un fichier par objet (image, signe, hypothèse) pour limiter les conflits de fusion. |
| Images | Stockées dans le dépôt via **Git LFS**. |
| Métadonnées d'image | Volume et résolution (ex. 20250821151737, 9,362 µm), site, surface ; modèle d'encre et paramètres (Reader V3, plans, passes, profondeurs, rotation, ton) ; aplanissement et chemin tifxyz. |
| Preuves | On **dessine un cadre** autour d'un signe sur une image ; le cadre est attaché à une lecture comme preuve **pour** ou **contre**, avec un commentaire. |
| Positions | Chaque rangée est une suite de **signes ancrés** et de **lacunes estimées** (« 2–4 lettres », largeur en mm, recalculée d'après la largeur moyenne des lettres). La **fin de ligne est connue** : les positions se comptent depuis la droite (fin −1 = dernière lettre), en fourchette quand une lacune incertaine s'intercale. |
| Certitude | **Conventions de Leyde** (sûre / pointée / trace illisible) + **alternatives classées** par signe (ex. Α ou Λ ou Δ), chacune argumentée. |
| Opus 5.5 | Appelé via la CLI **`claude -p`** de chaque membre, sur **son abonnement** (aucune clé d'API). Reçoit la grille de lettres avec certitudes **et les découpes** des signes douteux. Contexte fourni : grec en majuscules sans accents, milieu philodéméen / épicurien. |
| Rendu | Page **HTML / PDF** justifiée, **Leyde** avec apparat, export **EpiDoc / TEI**, export **LaTeX**. |

## Exigences par module

### Registre des lectures
- Historique daté et signé (auteur Git) de chaque changement de lecture : on peut voir quand et pourquoi une lettre a changé.
- Vue « signe » : toutes les découpes de ce signe sur toutes les images, côte à côte, triées par qualité.
- Une nouvelle image peut être rattachée aux signes existants sans retaper les hypothèses.

### Propositions de mots
- Entrée : rangées avec lettres sûres, alternatives, lacunes (min–max), découpes des signes douteux.
- Sortie attendue (JSON) : mots ou restitutions candidats, découpage dans la rangée, lettres qu'ils supposent, attestations (auteur, œuvre), objections, et signes dont Opus conteste la lecture.
- Chaque appel est conservé (prompt, images envoyées, réponse, date, membre) : une proposition reste citable dans le rendu.
- Une proposition peut être acceptée, rejetée ou laissée ouverte par l'équipe.

### Rendu final
- Texte diplomatique et texte restitué en regard.
- Pour chaque lettre retenue : les preuves (découpes + image source + métadonnées) et les alternatives écartées avec la raison.
- Apparat critique ; mention des propositions venues d'Opus et de leur statut.

## Point non retenu
- La mention « lecture à l'aveugle » n'a pas été retenue dans les métadonnées ; à réintroduire si l'équipe veut distinguer les relectures indépendantes.
