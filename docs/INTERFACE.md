# NexIT : système d'interface et vocabulaire

Référence commune pour toutes les pages. Une amélioration d'un composant doit profiter à toute
l'application : réutiliser ces composants plutôt que d'en créer de nouveaux.

## Principes

- **Le parcours du technicien d'abord** : choisir une zone, trouver l'équipement (scan ou recherche),
  confirmer, enregistrer, revenir à la liste à l'endroit où il était. Tout le reste est secondaire.
- **Une action pleine par écran**, en pétrole. Le reste : boutons blancs à bordure, liens, menus.
- **La couleur porte un sens** : états seulement (pastille point + mot). Jamais de décoration.
- **Des blocs, pas des cartes répétées** : surfaces blanches à bordure fine pour regrouper ce qui va
  ensemble (avancement, zones, constat, comparaison) ; à l'intérieur, des filets.
- **Icônes de contour** discrètes pour repérer (menu, titres de blocs, boutons, métadonnées).
- **Un seul thème**, clair.

## Fichiers

- `public/css/tokens.css` : tous les jetons (couleurs, ombres, rayons, espacements, typographie,
  dimensions, durées). C'est le seul endroit où une couleur est écrite.
- `public/css/nexit.css` : cadre, composants et pages. Chargée après `app.css` (ancienne feuille,
  conservée pour l'import GLPI) qu'elle surcharge. Ne plus rien ajouter à `app.css`.

## Identité « Pétrole »

| Rôle | Jeton | Valeur |
|---|---|---|
| Fond de l'application | `--color-paper` | `#F4F6F6` |
| Blocs, listes, fenêtres | `--color-surface` | `#FFFFFF` |
| Survols, en-têtes de groupe | `--color-surface-muted` | `#F0F3F3` |
| Texte principal | `--color-text-primary` | `#16262B` |
| Texte secondaire (≥ 4,5:1) | `--color-text-secondary` | `#56676C` |
| Action principale, sélection | `--color-accent` | `#0B6B74` |
| Fond d'un élément sélectionné | `--color-accent-subtle` | `#E2EFEF` |
| Bordures | `--color-border` / `--color-border-strong` | `#DCE3E4` / `#C5D0D2` |
| Signature de marque (« IT ») | `--color-brand` | `#F4772E` |

États (vive / fond / texte) : conforme et en production `--state-ok` vert ; écart et réparation
`--state-warn` ambre ; introuvable et panne `--state-bad` rouge ; stock et découvert `--state-stock`
prune ; reporté, non accessible, réformé `--state-off` gris. Classes `k-ok`, `k-warn`, `k-bad`,
`k-stock`, `k-off` qui définissent `--k`, `--ks`, `--kt`.

## Typographie

Manrope (embarquée) : titre de page 26 px / 750, titre de bloc 15 px / 750, texte 14 px / 500,
secondaire 12,5–13 px. Plex Mono pour les identifiants (N° de série, d'inventaire, MAC, UUID).
Pas de capitales espacées : surtitres et intitulés en minuscules, en gris.

## Cadre

| Largeur | Comportement |
|---|---|
| ≥ 1024 px | Colonne d'icônes de 64 px. Survol (140 ms) ou clavier : elle se déplie par-dessus le contenu ; Échap la referme. L'épingle la garde ouverte (mémorisé). |
| < 1024 px | Barre d'onglets en bas, libellés courts. Sur la fiche de contrôle, « Enregistrer » passe dans une barre collée au-dessus. |
| < 768 px | Lignes de liste réduites au nom, au détail et au bouton « Conforme » ; fenêtres en feuille depuis le bas. |

## Composants (nexit.css)

| Composant | Classe | Règle |
|---|---|---|
| Bloc | `.nx-block`, `.nx-block-head`, `.nx-block-body`, `.nx-block-foot` | Regrouper ; jamais une grille de blocs identiques |
| Bouton principal | `.btn.primary` | Pétrole ; un seul par écran |
| Bouton secondaire | `.btn` / `.btn.text` / `.icon-btn` | Blanc à bordure / sans fond / icône seule avec `data-tip` |
| État | `.nx-pill.k-*` (pastille douce), `.nx-st.k-*` (point + mot) | Toujours un mot, jamais la couleur seule |
| Filtres | `.nx-tabs` + `.n` (compteur) + `.dot` (couleur d'état) | Onglets avec compteurs |
| Choix | `.nx-choice` (`.state` pour les états, `.sm`) | Boutons `aria-pressed` |
| Progression | `.nx-progress` (`.lg`) | Conformes, écarts, introuvables, à revoir |
| Zones | `.nx-zone` (`.on`, `.done`) | Nom, reste à faire, barre |
| Tableau | `.nx-table` (`tr.link`, `tr.grp`, `td.chev`) | Filets horizontaux, lignes cliquables au clavier |
| Signalement | `.nx-note.k-*` | Filet d'état à gauche, fond très léger, icône |
| Vide | `.nx-empty` | Icône, titre, une phrase, éventuellement une action |
| Fenêtre, menu, notification | `modal()`, `menu()`, `toast()` (`ui.js`) | Notification au passé : « … enregistré : conforme. » |

## Accessibilité

Contrastes AA pour tout texte (y compris pastilles et sélection), focus clavier visible en pétrole,
listes navigables au clavier (Entrée, flèches), `/` pour la recherche, Ctrl+Entrée pour enregistrer,
Échap pour revenir à la liste. Animations coupées si le système demande moins d'animations.

## Glossaire

| Terme | Sens |
|---|---|
| Vue d'ensemble | Accueil de la campagne en cours |
| Inventorier | Liste de travail par zone |
| Zone | Site GLPI ; l'emplacement est le bureau ou la salle |
| Conforme | Présent et identique à la fiche GLPI |
| Avec écart | Présent, une information diffère |
| Introuvable | La fiche existe, l'équipement n'a pas été retrouvé (ce n'est pas « réformé ») |
| À revoir | Reporté (« Plus tard ») ou non accessible |
| Découvert | Trouvé sur place, absent de GLPI |
| État constaté | Production, panne, réparation, stock, réformé, constaté sur place ; jamais un écart |
| À examiner | Doublons, conflits, fiches incomplètes, incohérences, écarts à décider |
