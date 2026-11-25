# Documentation fonctionnelle

## 1. Analyse du classeur de référence

`Inventaire_Parc_Informatique.xlsx` contient 5 feuilles :

| Feuille | Rôle | Reprise dans l'application |
|---|---|---|
| Aide | Mode d'emploi, code couleur | Ignorée à l'import ; règles reprises (doublons, garanties) |
| Inventaire | Un équipement par ligne, en-têtes ligne 4, données lignes 5 à 504, volet figé | Table `equipements`, écran Inventaire |
| Maintenance | Une intervention par ligne, rattachée à un N° d'inventaire | Table `maintenances`, écran Maintenance et onglet de la fiche |
| Tableau de bord | Indicateurs calculés par formules | Écran Tableau de bord (indicateurs repris et complétés) |
| Listes | Menus déroulants et seuil d'alerte de garantie | Table `listes`, table `parametres`, écran Paramètres |

### Colonnes de la feuille Inventaire

| Col. | Intitulé | Type / contrôle du classeur | Champ |
|---|---|---|---|
| A | N° inventaire | Texte ; doublon en rouge | `num_inventaire` |
| B | N° d'immobilisation | Texte ; doublon en rouge | `num_immobilisation` |
| C | Type d'équipement | Liste (Listes!A) | `type_equipement` |
| D | Marque | Texte | `marque` |
| E | Modèle matériel | Texte | `modele` |
| F | N° de série | Texte ; doublon en rouge | `num_serie` |
| G | Année de production | Entier 1990-2100 | `annee_production` |
| H | Nom d'hôte | Texte ; doublon en rouge | `nom_hote` |
| I | Adresse IP | Texte ; doublon en rouge | `adresse_ip` |
| J | Système d'exploitation / firmware | Texte | `systeme_exploitation` |
| K | Utilisateur affecté | Texte | `utilisateur` |
| L | Service | Liste (Listes!B) | `service` |
| M | Site / Localisation | Liste (Listes!C) | `site` |
| N | Date d'achat | Date ≥ 01/01/1990, format jj/mm/aaaa | `date_achat` |
| O | Garantie (mois) | Entier 0-120 | `garantie_mois` |
| P | Fin de garantie (auto) | `EDATE(N;O)` | calculé |
| Q | Statut garantie (auto) | Expirée / Expire bientôt (seuil Listes!J5) / Sous garantie | calculé |
| R | Âge en années (auto) | `ARRONDI((AUJOURDHUI()-N)/365,25;1)` | calculé |
| S | État | Liste fixe : Neuf, Bon, Usagé, Défectueux | `etat` |
| T | Statut | Liste fixe : En service, En stock, En réparation, Réformé | `statut` |
| U | Dernière maintenance (auto) | Max des dates de la feuille Maintenance | calculé |
| V | Observations | Texte | `observations` |

Champ ajouté : **Adresse MAC** (`adresse_mac`, facultatif). Absent du classeur, il est explicitement
demandé pour la détection des doublons et correspond à une information gérée par GLPI. Il est
signalé comme « complément, hors classeur » dans le formulaire et placé en fin d'export Excel.

### Observations et incohérences relevées dans le classeur

- La ligne 5 de l'Inventaire et la ligne 5 de la Maintenance sont des **lignes d'exemple**
  (Observations « EXEMPLE : écrasez cette ligne… »). L'import les détecte et les ignore par défaut.
- La colonne « Statut » du classeur est un **statut d'exploitation** ; elle est distincte du
  **statut de vérification** de la fiche (À vérifier… Prêt pour GLPI), ajouté par
  l'application. Les deux coexistent.
- Les doublons du classeur sont signalés par égalité stricte (`NB.SI`). NexIT applique la même
  exigence d'exactitude (voir § 4), en ignorant seulement les espaces de bord et la casse.
- Une IP identique est marquée comme doublon dans le classeur ; NexIT ne s'en sert pas pour
  rapprocher des fiches (les adresses DHCP sont réattribuées).
- La capacité du classeur est limitée à 500 lignes ; l'application n'a pas cette limite.
- La colonne « Coût (FCFA) » de la feuille Maintenance est ignorée : NexIT ne suit aucune donnée financière.

## 2. Situation et pannes

La situation d'une machine se déduit du statut, de l'état et des pannes en cours. Une panne en cours ou
l'état « Défectueux » l'emporte sur le statut, sauf pour une machine réformée.

| Situation | Famille | Condition |
|---|---|---|
| En production | En production | Statut « En service », sans panne |
| En panne | À l'arrêt | Panne en cours ou état « Défectueux » |
| En réparation | À l'arrêt | Statut « En réparation » |
| En stock | Hors production | Statut « En stock » |
| Réformé | Hors production | Statut « Réformé » |

La disponibilité est la part de machines en production parmi le parc actif (production et arrêts,
hors stock et réformées).

Déclarer une panne ouvre un suivi et passe la machine à l'état « Défectueux », et au statut
« En réparation » si elle part en réparation. Une seule panne peut être en cours par machine. La
clôture indique l'issue : remise en service, retour en stock ou réforme. L'état d'avant la panne est
rétabli, et si une résolution est saisie, une intervention corrective terminée est créée.
Une panne déclarée par erreur peut être supprimée : la machine reprend sa situation d'avant.
Changer la situation d'une machine en panne exige de clôturer d'abord la panne. Les changements de
situation ne remettent pas en cause la validation de la fiche.

La disponibilité mensuelle de l'accueil vaut 1 moins les jours de panne divisés par (parc actif × jours du
mois). Elle repose sur les pannes déclarées. Les tendances des indicateurs s'appuient sur un relevé quotidien
du parc : elles n'apparaissent qu'à partir du deuxième jour d'utilisation.

## 2 bis. Statuts de vérification

| Statut | Signification | Condition d'accès |
|---|---|---|
| À vérifier | Fiche créée ou importée, non contrôlée | Par défaut |
| En cours de vérification | Contrôle commencé | Libre ; automatique si les informations d'une fiche validée changent |
| À corriger | Erreurs à reprendre | Libre ; automatique pour les lignes invalides importées « À corriger » |
| Validé | Données contrôlées | Aucune anomalie bloquante, aucun doublon exact ni conflit d'identifiants non traité |
| Prêt pour GLPI | Peut être intégré | Idem |

Tout changement est tracé dans l'historique.

## 3. Contrôles

**Bloquants à l'enregistrement** (format) : année 1990-2100, garantie entière 0-120, date valide
≥ 01/01/1990, adresse IP (v4/v6), adresse MAC, UUID (8-4-4-4-12), nombre de ports, longueurs maximales.

**Anomalies** (enregistrement possible, validation conditionnée), rangées par nature dans l'écran
Qualité, sans mélanger information absente et information fausse :

| Code | Nature | Gravité | Règle |
|---|---|---|---|
| champ_obligatoire | À compléter | Bloquante | Champ obligatoire vide (réglage général, ou propre au type d'équipement) |
| garantie_absente / achat_absent | À compléter | Alerte | Suivi de garantie impossible |
| annee_future / achat_futur | Incohérence | Bloquante | Année de production ou date d'achat dans le futur |
| hors_liste | Incohérence | Alerte | Valeur absente des listes de référence |
| serie_generique | Incohérence | Alerte | N° de série de remplissage (N/A, 0000, inconnu…) |
| production_apres_achat | Incohérence | Alerte | Année de production postérieure à l'année d'achat |
| reforme_affecte / stock_affecte | Incohérence | Alerte | Réformé ou en stock mais affecté à une personne réelle (« Rebut », « ANONYME »… ne comptent pas) |
| neuf_ancien | Incohérence | Alerte | État « Neuf » pour un achat de plus de 3 ans |
| ligne_exemple | Incohérence | Alerte | Mention « EXEMPLE » (ligne modèle du classeur) |

Le nom de machine (« Nom » dans GLPI) n'a pas de format imposé : c'est souvent un nom d'hôte, parfois
un libellé (« 01 SERVEUR FICHIERS-CLUST1 »).

## 4. Détection des doublons : correspondances exactes uniquement

Identifiants examinés : **N° de série, N° d'inventaire, UUID** (seulement s'il a le format
8-4-4-4-12), **identifiant GLPI** (même type d'objet), **adresse MAC** (même adresse quelle que soit
l'écriture : `00:1A…` ou `001a…`).

Deux valeurs correspondent si elles sont identiques une fois retirés les espaces de début et de fin,
sans tenir compte des majuscules. Rien d'autre : `CZC627927G` et `CZC627927T` sont différents,
`SN-8F3K92X` et `8F3K92X` aussi, `INF-001` et `INF-0001` aussi. Le nom d'hôte, le modèle, l'adresse IP
et l'utilisateur ne rapprochent jamais deux fiches. Aucun score, aucun calcul de similarité.

Un identifiant vide, ou une valeur générique (N/A, 0000, « To be filled by O.E.M. »…), n'est jamais
une clé.

Les fiches qui partagent un identifiant forment **un groupe**, présenté une seule fois (49 fiches
partageant un N° d'inventaire = un groupe, et non 1 176 paires) :

- **Doublon exact** : aucun autre identifiant ne se contredit (champs vides d'un côté acceptés). Deux
  enregistrements GLPI d'identifiants différents pour le même N° de série sont un doublon exact : la
  machine figure deux fois dans GLPI.
- **Conflit d'identifiants** : un identifiant est partagé alors qu'un autre diffère (même N°
  d'inventaire, N° de série différents ; même MAC, N° de série différents). Ce sont probablement des
  équipements distincts dont une référence est fausse (souvent un N° de commande saisi comme N°
  d'inventaire). Jamais de fusion automatique.

Comparaison côte à côte : N° d'inventaire, N° de série, UUID, MAC, type, marque, modèle, nom d'hôte,
utilisateur, site, service, statut, identifiant GLPI. Décisions : *Équipements distincts* (le groupe
n'est plus signalé tant que les mêmes fiches le composent), *À vérifier sur place*, ou **fusionner
deux fiches** sur demande : choix des valeurs champ par champ, rattachement des pannes et
interventions, l'autre fiche est écartée (restaurable) ou supprimée. Aucune fusion ni suppression
automatique.

## 5. Import

Formats : XLSX, CSV et SLK. CSV : encodage (UTF-8 avec ou sans BOM, UTF-16, Windows-1252) et
séparateur (`;`, `,`, tabulation, lu sur la ligne d'en-tête) détectés ; champs entre guillemets
contenant le séparateur, des guillemets doublés ou des retours à la ligne lus sans décaler les
colonnes. Chaque ligne garde le numéro de la ligne du fichier où elle commence ; les lignes dont le
nombre de colonnes diffère de l'en-tête sont signalées.

Un fichier contenant une colonne propre à GLPI (ID, Entité, Date de création…) est un export GLPI.
Une liste d'ordinateurs (colonne « Système d'exploitation ») est reconnue sans préciser l'objet.

### Correspondance GLPI → NexIT

| Colonne GLPI | Champ NexIT | Règle |
|---|---|---|
| ID | Identifiant source GLPI | Distinct du N° d'inventaire ; relie la fiche aux imports suivants |
| Nom | Nom / nom d'hôte | « ANONYMOUS », « PERDU », « REBUT »… ne sont pas des noms : ignorés |
| Système d'exploitation - Nom | Système d'exploitation | Tel quel |
| Lieu | Site / Localisation | Hiérarchie « A > B » rapprochée des sites ; un lieu qui décrit une sortie du parc (Cession, PERDU, REBUT, DON…, RETRAIT SANS PAPIER, RETOURNER AUX FOURNISSEURS) n'est pas un site : valeur gardée comme « Lieu GLPI » |
| Statut | Statut (+ État) | Production → En service ; Panne → En service + Défectueux ; Stock → En stock (Nouveau → Neuf, Bon état → Bon) ; réparation → En réparation ; Rebut, réforme, cession, don, perte, retrait, retour fournisseur → Réformé. Statut GLPI d'origine conservé |
| Utilisateur (sinon Usager) | Utilisateur | « Rebut », « ANONYME »… ignorés |
| Numéro d'inventaire | N° de commande | Dans ce GLPI, la colonne porte le N° de bon de commande, partagé par tout un lot : il n'identifie pas une machine et ne sert jamais à détecter des doublons. Réglage GLPI « Colonne Numéro d'inventaire » : N° de commande (par défaut) ou N° d'inventaire si un autre GLPI y range de vrais N° d'inventaire |
| Numéro de série | N° de série | Tel quel |
| UUID | UUID | Seulement au format 8-4-4-4-12 ; une autre valeur (date, année) est recopiée dans les observations |
| Modèle | Modèle (et Marque) | Marque déduite si le modèle la nomme : HP, Lenovo, Dell, Apple (MacBook, iMac), Microsoft (Surface), Fujitsu… Sinon laissée vide |
| Fabricant | Marque | Si la colonne existe |
| Commentaires | Observations | Retours à la ligne conservés |
| Type | Type d'équipement | DESKTOP → Ordinateur de bureau ; PORTABLE / LAPTOP → Ordinateur portable ; SERVEUR → Serveur ; TABLETTE → Tablette ; SCANNER → Scanner ; imprimante, écran, switch… reconnus. Un type inconnu reste « à classer » |
| Usager numéro, Date de création, Plugins…, Adresse | — | Ignorées (listées dans l'aperçu) |

Aucun champ n'est inventé : sans colonne Service, le service reste à compléter. Les valeurs de types,
statuts et lieux sont présentées dans l'aperçu avec leur correspondance ; l'utilisateur peut les
changer, et ses choix sont retenus pour les imports suivants (modifiables dans Réglages). Un type ou
un lieu inconnu n'est jamais ajouté aux listes sans accord.

### Classement des lignes (aperçu)

| Résultat | Règle | Action par défaut |
|---|---|---|
| Nouvelle | Aucun identifiant partagé | Ajouter (« à compléter » si des champs obligatoires manquent) |
| Déjà importée | Même identifiant GLPI qu'une fiche | Relier et compléter les champs vides ; écarts affichés, « Mettre à jour » sur demande |
| Correspondance exacte | Un identifiant exact désigne une fiche, sans contradiction | Relier et compléter (GLPI) ou ignorer (classeur) |
| Doublon dans le fichier | Même identifiant qu'une ligne précédente, sans contradiction | Ajouter si ce sont deux enregistrements GLPI (signalés en Qualité), sinon ignorer |
| Conflit d'identifiants | Identifiant partagé, autre identifiant différent | Ajouter si seul le N° d'inventaire est partagé ; sinon ignorer, à examiner |
| Inexploitable | Aucun identifiant ni libellé | Ignorer |

Des valeurs au mauvais format (IP, date…) ne rejettent pas la ligne : elle est ajoutée sans ces
valeurs, recopiées dans les observations, et marquée « À corriger ». Une fiche n'est jamais écrasée
sans demande : « Relier et compléter » ne remplit que les champs vides ; « Mettre à jour » remplace,
après affichage des écarts ; le lien vers un autre identifiant GLPI n'est jamais remplacé en silence.

Réimport du même fichier : chaque ligne est retrouvée par son identifiant GLPI, rien n'est créé.

Interventions de maintenance (classeur) importées si leur N° d'inventaire existe dans la base ou dans
le fichier ; doublons d'intervention ignorés.

## 5 bis. Catégories et types d'équipement

Une **famille** regroupe des **types** réels :

| Famille | Types par défaut | Champs techniques |
|---|---|---|
| Ordinateurs | Ordinateur de bureau, Ordinateur portable, Tablette | Nom d'hôte, IP, MAC, système, UUID |
| Impression et numérisation | Imprimante, Scanner | IP, MAC |
| Réseau et sécurité | Switch, Routeur, Pare-feu, Point d'accès Wi-Fi | Nom d'hôte, IP de gestion, MAC (+ nombre de ports pour switchs et routeurs) |
| Serveurs et infrastructure | Serveur, Onduleur, Écran, Périphérique | Serveur : comme un ordinateur ; autres : champs communs |
| Autres équipements | Autre | Nom d'hôte, IP, MAC |

Champs communs à tous : N° d'inventaire, type, marque, modèle, N° de série, N° d'immobilisation,
année, N° de commande, date d'achat, garantie, site, service, utilisateur ou responsable, statut, état, observations,
identifiant GLPI. Un champ technique déjà renseigné reste toujours affiché, même s'il n'est pas prévu
pour le type.

Dans Réglages : ajouter une famille ou un type, renommer (les fiches suivent), fusionner deux types
(« TABLETTE » dans « Tablette »), déplacer un type, choisir ses champs techniques et ses champs
obligatoires, désactiver un type ou une famille (les fiches restent ; ils ne sont plus proposés à
l'ajout). Un type sans fiche peut être supprimé.

Ajout d'un équipement : famille, type, puis formulaire adapté ; les identifiants déjà utilisés sont
signalés pendant la saisie (correspondance exacte), un N° d'inventaire peut être proposé selon le
format réglé (INF-{0000} par défaut). Aucun N° de série, IP ou autre donnée technique n'est généré.
« Enregistrer et ajouter un autre » garde le type, le modèle, le lieu et la situation.

Supervision : la situation affichée est celle enregistrée dans NexIT (statut, état, pannes
déclarées). NexIT ne mesure pas la disponibilité réseau des équipements et n'affiche jamais un
équipement comme joignable ou hors ligne.

## 6. Exports

- **Excel** : feuilles Inventaire (colonnes A-V du classeur + Adresse MAC, Statut de vérification,
  Anomalies, ID) et Maintenance, en-têtes ligne 4 : le fichier est réimportable.
- **CSV** : séparateur `;`, UTF-8 avec BOM, dates jj/mm/aaaa.
- **GLPI** : voir le README et le `LISEZMOI.txt` de l'archive.

Les fiches écartées comme doublons ne sont jamais exportées.

## 7. Inventaire physique

Module distinct du Parc : le Parc est la base de référence (fiches GLPI et manuelles), l'inventaire
physique est le recensement réel sur le terrain, mené par campagnes.

C'est un espace de travail à part : en y entrant, le menu et la barre de NexIT disparaissent au profit
d'un bandeau propre (logo, campagne, avancement, technicien, export, « Quitter ») et de ses onglets
(Tableau de bord, À inventorier, Inventoriés, Écarts, Introuvables, Découverts, Campagnes). « Quitter »
ramène à NexIT. Le nom du technicien se règle depuis le bouton du bandeau (le même que dans Réglages)
et il est demandé avant le premier contrôle s'il manque.

### Deux statuts indépendants

| Situation de l'équipement (Parc) | Statut d'inventaire physique (campagne) |
|---|---|
| En production, En panne, En réparation, En stock, Réformé | À inventorier, Inventorié conforme, Inventorié avec écart, Introuvable, Non accessible, Reporté |

Un ordinateur peut être « En panne » et « Inventorié conforme » : il a été retrouvé et identifié, il est
en panne. Le statut d'inventaire ne vient que des contrôles enregistrés explicitement : ouvrir ou
consulter une fiche ne l'inventorie pas. Un contrôle ne modifie jamais la situation ni la fiche du Parc.

### Campagnes

- Nom, date de début, fin prévue facultative, périmètre (sites, catégories, types ; vide = tout).
  Les équipements réformés (cédés, perdus, au rebut) sont exclus par défaut, une case permet de les
  inclure. Les fiches écartées comme doublons ne sont jamais dans le périmètre.
- Cycle : en préparation → en cours ↔ en pause → terminée. Une seule campagne ouverte (en cours ou en
  pause) à la fois. Les contrôles ne s'enregistrent que si la campagne est en cours.
- Au démarrage, tout le périmètre est « À inventorier » : 0 inventorié, 0 %. Exister dans GLPI ou dans
  NexIT ne vaut pas inventaire.
- Membres : les fiches du périmètre, plus toute fiche contrôlée dans la campagne (trouvée hors de son
  site, par exemple). À la clôture, les compteurs et la liste des membres sont figés.
- Chaque campagne garde ses propres contrôles : une campagne annuelle ou complémentaire n'écrase rien.
- Doublons et conflits : signalés sur le tableau de bord (« N fiches ne font pas forcément N
  équipements ») et sur la fiche de contrôle, avec les autres fiches du groupe. Rien n'est fusionné.

### Compteurs

- Inventoriés = conformes + avec écart (retrouvés physiquement).
- Traités = inventoriés + introuvables (cherchés).
- Restants = à inventorier + reportés + non accessibles.
- Avancement = traités / total. Avancement par site, catégorie, type et service, calculé de même.

### Contrôle sur le terrain

1. Choisir sa zone (site, catégorie, type, service, utilisateur, situation), retenue sur ce poste.
2. Saisir un identifiant (au clavier ou avec un lecteur de codes-barres). Correspondance exacte (N° d'inventaire, N° de série, nom d'hôte,
   N° de commande, UUID, MAC, ID GLPI ; espaces et casse ignorés) sur une seule fiche : elle s'ouvre.
   Plusieurs fiches (N° de commande partagé, doublon) ou seulement des résultats partiels : l'utilisateur
   choisit. Aucune association automatique incertaine. Aucune fiche : proposition de déclarer une
   découverte.
3. Fiche de contrôle : informations enregistrées et valeurs constatées, préremplies. Chaque différence
   (espaces et casse ignorés) est signalée en direct.
4. « Confirmer comme inventorié » si tout correspond, « Enregistrer avec N écarts » sinon ; « Absent ou
   inaccessible » : introuvable, non accessible ou reporté, avec un motif. Ctrl + Entrée valide (ignoré
   dans la première demi-seconde, et pendant un enregistrement) ; Alt + → passe au suivant.
5. NexIT enregistre le résultat, la date et l'heure, le technicien (nom défini dans Réglages, demandé
   s'il manque), les valeurs constatées, les écarts et le commentaire, puis ouvre le prochain équipement
   jamais contrôlé de la zone.

Un nouveau contrôle du même équipement dans la même campagne devient le contrôle actif ; les précédents
restent dans l'historique. En lot, seuls « Reporté » et « Non accessible » sont possibles : un
inventaire se confirme équipement par équipement.

### Écarts

Pour chaque écart : valeur enregistrée, valeur constatée, puis décision. « Corriger la fiche » reporte
la valeur constatée dans le Parc (confirmation demandée, modification tracée dans l'historique de la
fiche) ; « Maintenir » garde l'information existante. Observations ajoutables. Tous les écarts décidés :
résolu ; « Marquer comme résolu » et « Rouvrir » restent possibles. La fiche n'est jamais modifiée
sans cette décision.

### Introuvable et non référencé

- Introuvable : la fiche existe mais l'équipement n'a pas été retrouvé. Il n'est ni réformé, ni perdu,
  ni supprimé : il reste au Parc, avec site, emplacement et utilisateur attendus, date de recherche,
  technicien et motif. « Reprendre » rouvre sa fiche de contrôle.
- Non référencé (« découvert ») : matériel trouvé sur le terrain et absent du Parc. Déclaré avec
  catégorie, type, marque, modèle, N° de série, N° d'inventaire, site, emplacement, responsable,
  observation, date. Si un identifiant existe déjà au Parc (correspondance exacte), NexIT propose
  d'inventorier la fiche existante. Aucun identifiant GLPI n'est attribué. « Créer la fiche » ajoute
  l'équipement au Parc (source « inventaire ») et le compte comme inventorié. Export CSV aux colonnes
  proches de GLPI pour faciliter son ajout.

### Champ « Emplacement précis »

Nouveau champ de la fiche (bureau, salle, étage), distinct du site. Il se renseigne dans le Parc ou se
corrige depuis un écart d'inventaire.

### Rapports

Excel complet (Bilan, Par site, Par catégorie, Par type, Par service, Inventoriés, Restants,
Introuvables, Écarts, Découverts) ; CSV par liste ; rapport imprimable (impression ou PDF via
« Microsoft Print to PDF »). Aucune synchronisation avec GLPI.

## 8. Recentrage sur l'inventaire physique (novembre 2026)

NexIT se concentre sur trois piliers : la liste de référence (GLPI), le contrôle physique et la qualité des données.

### Doublons et anomalies
- **Doublon exact** : un identifiant fort (N° de série, N° d'inventaire, identifiant GLPI) est partagé et aucun autre identifiant ne se contredit.
- **Conflit d'identifiants** : un identifiant fort est partagé alors qu'un autre diffère.
- **Doublon potentiel** : seules l'adresse MAC ou l'UUID sont partagées (même si les N° de série diffèrent). Ces identifiants peuvent passer d'une machine à l'autre : c'est un signal à confirmer, présenté à part, jamais confirmé automatiquement. Les valeurs vides, génériques ou non fiables sont ignorées.
- **Fiches incomplètes** et **incohérences** : listées avec ce qui manque ou se contredit.
- **Décisions** : À vérifier, Confirmée, Faux positif, Résolue, Reportée. Chaque décision est enregistrée (date, technicien, commentaire) dans l'historique des fiches concernées, sans effacer les précédentes. Seules « Faux positif » et « Résolue » retirent un groupe des anomalies à examiner. Rien n'est jamais fusionné ni supprimé.

### État physique et état opérationnel
- L'**état physique** est le résultat du contrôle : présent (conforme ou avec écart), non accessible, introuvable, reporté.
- L'**état opérationnel constaté** (en production, en panne, en réparation, en stock, réformé) est noté pendant le contrôle. Il n'est jamais un écart et ne modifie jamais la fiche : la valeur GLPI d'origine est conservée avec le contrôle et comparée au constat dans le bilan. Les différences figurent dans l'export « Corrections GLPI ».

### Campagnes
- Préparation en 4 étapes : campagne (nom, technicien, début, périmètre), liste de référence (liste actuelle ou nouveau fichier GLPI), analyse des anomalies du périmètre, démarrage. Une seule campagne en cours à la fois ; une autre peut être créée en préparation.
- Bilan : inventaire physique, état constaté comparé à GLPI, qualité des données, priorités ; exports CSV, Excel et corrections pour GLPI.

### Écrans retirés, données conservées
Les écrans Parc, Pannes, Maintenance, Journal et Qualité n'existent plus. Leurs données (pannes, interventions, historique, décisions) restent en base ; pannes et interventions sont listées dans la fiche de référence.
