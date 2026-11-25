# NexIT : documentation technique

NexIT (*Inventaire · Contrôle · Suivi*) est un outil local, complémentaire de GLPI.

## Pile

| Couche | Choix | Raison |
|---|---|---|
| Serveur | Node.js ≥ 22.13, Express 5 | Gestion native des erreurs asynchrones |
| Base | SQLite via `node:sqlite` | Persistant, fichier unique, aucune compilation native |
| Excel | exceljs | Lecture/écriture XLSX en JavaScript pur |
| Upload | multer (mémoire) | Fichier jamais écrit sur disque |
| Zip | archiver | Paquet GLPI, archive du projet |
| Interface | HTML/CSS/JS (modules ES) sans étape de build | Chargement immédiat, simple à déployer |
| Tests | `node:test` | Aucun framework supplémentaire |

## Arborescence

```
server/
  index.js, app.js, config.js, errors.js
  db/schema.sql            schéma de la version 1
  db/connection.js         ouverture, migrations (MIGRATIONS), données de référence, transactions
  domain/                  règles métier pures (sans base ni HTTP)
    fields.js              référentiel des champs, listes, statuts, situations, correspondance GLPI
    situation.js           situation d'une machine et disponibilité
    glpi.js                traduction d'une ligne d'export GLPI
    normalize.js, dates.js, computed.js, validation.js
    categories.js          familles et types par défaut, champs techniques par type
    duplicates.js          doublons : groupes de fiches partageant un identifiant exact
    inventaire.js          inventaire physique : statuts, comparaison constaté/enregistré, périmètre, compteurs
  repositories/            accès SQL (un dépôt par table ; categoryRepository : familles, types, décisions de groupes)
  services/
    analysisService.js     vue enrichie en cache (calculs, situation, anomalies, doublons, recherche)
    equipmentService.js    recherche, CRUD, statuts, situations
    panneService.js        déclaration, clôture, vue d'ensemble des pannes
    duplicateService.js, maintenanceService.js, referenceService.js
    dashboardService.js    indicateurs de l'accueil, en cache par filtre
    tabularReader.js       lecture CSV (encodage, séparateur, lignes réelles), SLK et XLSX
    importService.js       analyse et confirmation des imports
    exportService.js       Excel, CSV, paquet GLPI
    inventaireService.js   campagnes, contrôles, écarts, découvertes, avancement, exports de campagne
  routes/api.js            API REST
public/
  index.html, logo.svg, css/app.css, fonts/ (polices embarquées, fonctionne hors ligne)
  js/app.js                routage, navigation, recherche globale
  js/api.js                client de l'API et cache des lectures
  js/ui.js, js/charts.js   composants et graphiques SVG
  js/illustrations.js      scène de bureau et dessin par type de machine
  js/machine.js            page fiche, formulaire adapté au type, ajout guidé (famille, type, formulaire)
  js/views/                accueil, inventaire (inventaire physique), parc, pannes, maintenance, qualite, echanges, journal, reglages
tests/                     règles métier, API, GLPI, migration, charge
scripts/package-zip.js     archive du projet
```

Règle de dépendance : `routes → services → (domain, repositories)`. Le domaine ne dépend de rien.

## Schéma de la base

Voir `server/db/schema.sql` et `MIGRATIONS` dans `server/db/connection.js`. Tables : `equipements`, `maintenances`, `pannes`, `instantanes` (une ligne par jour, pour les tendances), `listes`, `parametres`,
`historique`, `familles`, `types_config`, `decisions_groupes`, `decisions_doublons` (ancienne, conservée),
`imports`, `schema_version`. Le schéma est appliqué à chaque démarrage (`CREATE TABLE IF NOT EXISTS`)
puis les migrations manquantes s'exécutent, chacune dans une transaction (SQL `up`, puis fonction
`run` facultative). Avant de migrer une base existante, une copie complète est écrite dans
`sauvegardes/avant-migration-vX-vers-vY-AAAA-MM-JJ.db` : pour revenir en arrière, arrêter NexIT et
remettre cette copie à la place de `inventaire.db`.

- Version 4 : retire la colonne `maintenances.cout`.
- Version 5 : colonnes `uuid`, `nb_ports`, `glpi_statut`, `glpi_lieu` ; tables `familles`,
  `types_config` (type = libellé de la liste `type_equipement`, famille, champs techniques JSON,
  obligatoires JSON ou NULL, actif) et `decisions_groupes` ; chaque type existant reçoit une famille ;
  réparations : marqueurs `$$##$$` des imports GLPI remplacés par des retours à la ligne, type d'objet
  GLPI rétabli à « Computer » pour les fiches issues d'un export d'ordinateurs. Ajouts uniquement :
  aucune fiche, aucun historique ni réglage supprimé.
- Version 6 : colonne `num_commande` (N° de bon de commande, jamais un identifiant de doublon). Pour
  les fiches créées par un import GLPI (`source = 'glpi'`), la valeur de `num_inventaire` passe dans
  `num_commande`, sauf si elle a été modifiée à la main dans NexIT (historique) ; chaque déplacement
  est tracé dans l'historique de la fiche. Rien n'est fait si `glpi_colonne_inventaire` vaut
  `num_inventaire`.
- Version 7 : inventaire physique (colonne `emplacement`, tables `campagnes`, `inventaire_controles`,
  `inventaire_decouvertes`, `inventaire_operations`). Ajouts uniquement ; aucune campagne n'est créée
  d'office.

`server/services/upkeepService.js` : tâches de fond lancées par `server/index.js` (relevé quotidien
`instantanes`, contrôle d'intégrité, sauvegarde `VACUUM INTO` dans `BACKUP_DIR`, rotation `BACKUP_KEEP`).

Les colonnes calculées (fin de garantie, statut de garantie, âge, dernière maintenance) ne sont
pas stockées : elles dépendent de la date du jour et du seuil paramétré.

## Performances

`analysisService` calcule une fois la vue complète (champs calculés, situation, anomalies, texte de
recherche). Toute écriture change `state.version`, ce qui invalide le cache. La détection des doublons
n'est relancée que si `state.identity` change (`state.bump()`) : pannes, situations, maintenance et
vérification passent par `state.bumpOps()`. Elle regroupe les fiches par valeur exacte d'identifiant
(un passage, sans comparaison de paires).

Mesures sur 10 000 équipements (test `performances`) : recherche 4 ms, liste filtrée 8 ms, accueil en
cache 15 ms, recalcul complet après écriture 229 ms. Inventaire physique, même volume : tableau de bord
9 ms, liste de travail 8 ms, contrôle + équipement suivant 7 ms, lot de 500 reports 133 ms, export Excel
de campagne 252 ms. L'état d'une campagne se calcule à la demande à partir de la vue en cache et des
contrôles actifs (index `campagne_id, actif`) ; il n'invalide pas le cache d'analyse. Les listes envoient des fiches allégées
(`?details=1` pour le détail) et les réponses sont compressées.

Côté interface : pas de framework ni de build, modules préchargés, page affichée depuis le cache puis
rafraîchie, requêtes de recherche périmées annulées, page précédente gardée à l'écran tant que la
suivante n'est pas prête.

## API REST (préfixe `/api`)

| Méthode | Route | Rôle |
|---|---|---|
| GET | /meta | Référentiel des champs, statuts, listes, paramètres |
| GET | /tableau-de-bord | Indicateurs (`site`, `service`, `famille`, `type_equipement`) : situations, par famille, ajouts récents, à traiter, qualité (manquants, incohérences, doublons exacts, conflits) |
| GET | /parc/categories | Équipements par famille et par type, avec leur situation (mêmes filtres que /equipements) |
| GET | /categories | Familles, types, champs techniques et obligatoires, nombre de fiches |
| POST / PUT | /familles, /familles/:cle, /familles-ordre | Ajout, nom, icône, activation, ordre |
| POST / PUT | /types | Ajout `{ type, famille }` ; modification `{ type, famille?, champs?, obligatoires?, actif?, nom?, fusion? }` |
| GET | /compteurs | Pastilles de la navigation |
| GET | /recherche | Recherche globale (`q`) |
| GET | /pannes | Vue d'ensemble des pannes |
| POST | /equipements/:id/pannes | Déclaration d'une panne |
| POST | /pannes/:id/cloturer | Clôture (`issue`, `date_fin`, `resolution`, `technicien`) |
| PUT/DELETE | /pannes/:id | Modification / suppression |
| POST | /equipements/situation | `{ ids, situation }` : production, stock, reparation, reforme |
| GET | /sauvegarde | Copie de la base |
| GET | /sante | Contrôle réel : requête sur la base, intégrité (`PRAGMA quick_check`, quotidien), dernière sauvegarde automatique. 503 si la base ne répond pas ou est corrompue |
| GET | /equipements | Recherche (`q`, `famille`, filtres par champ de liste, `statut_verification`, `statut_garantie`, `anomalies` = incomplet / incoherent / sans, `anomalie_code`, `anomalie_champ`, `doublons` = exacts / conflits / avec, `sans_inventaire`, `situation`, `groupe`, `glpi`, `details`, `f_<champ>`, `sort` (dont `created_at`), `dir`, `page`, `pageSize`) |
| GET | /equipements/identifiants | Fiches portant déjà exactement un des identifiants donnés (`num_serie`, `num_inventaire`, `uuid`, `adresse_mac`, `exclure`) |
| GET | /equipements/prochain-inventaire | Prochain N° libre selon `format_inventaire` |
| POST | /equipements | Création |
| GET/PUT/DELETE | /equipements/:id | Fiche détaillée / modification (`updated_at` pour détecter les conflits) / suppression |
| POST | /equipements/statut | `{ ids, statut, commentaire }` changement de statut (avec refus motivés) |
| POST | /equipements/:id/restaurer | Restauration d'une fiche écartée |
| GET | /equipements/archives | Fiches écartées |
| GET | /equipements/valeurs/:champ | Valeurs distinctes (suggestions) |
| GET/POST | /equipements/:id/maintenances | Interventions d'un équipement |
| GET | /maintenances ; PUT/DELETE /maintenances/:id | Journal de maintenance |
| GET | /doublons | Groupes (`nature` = exact / conflit, `statut` = a_traiter, verification, resolus) |
| GET | /doublons/groupe?cle= | Comparaison des fiches d'un groupe |
| POST / DELETE | /doublons/decision | `{ cle, decision, commentaire }` / `?cle=` |
| POST | /doublons/fusion | `{ keepId, otherId, choix, traitement, commentaire }` |
| POST | /imports | Analyse d'un fichier (multipart : `fichier`, `objet` pour le type d'objet GLPI) |
| GET | /imports ; /imports/:id | Historique / analyse |
| POST | /imports/:id/confirmer | `{ actions, actions_maintenance, listes, correspondances: { types, statuts, lieux } }` |
| POST | /imports/:id/annuler | Abandon |
| GET | /exports/apercu, /exports/excel, /exports/csv, /exports/glpi | `perimetre` = tous, valides, prets (+ filtres de recherche) |
| GET/POST/PUT/DELETE | /listes… | Listes de référence (`PUT /listes/:id` avec `fusion` pour fusionner deux valeurs) |
| GET/PUT | /parametres | Seuil, champs obligatoires, format du N° d'inventaire, correspondance GLPI (types d'objets, `glpi_types`, `glpi_statuts`, `glpi_lieux_hors_site`, `glpi_colonne_inventaire` = num_commande / num_inventaire) |
| GET | /historique | Journal (`action`, `equipement_id`, `limit`, `offset`) |

Erreurs : JSON `{ message, erreurs?: [{ field, message }] }` avec les codes 400 (validation),
404, 409 (conflit, doublon de valeur, import déjà confirmé), 413 (fichier trop volumineux), 500.
L'auteur des actions est transmis par l'en-tête `X-Auteur` (encodé URI).

## Inventaire physique : données et API

Migration v7 : colonne `equipements.emplacement` et quatre tables.

- `campagnes` : nom, dates, statut (`preparation` | `en_cours` | `en_pause` | `terminee`), périmètre JSON
  `{ sites, familles, types, reformes }`, bilan JSON figé à la clôture (compteurs, membres).
- `inventaire_controles` : un enregistrement par contrôle, jamais modifié sauf les décisions sur ses
  écarts. `actif = 1` pour le dernier contrôle d'un équipement dans la campagne. `attendu` (valeurs
  enregistrées au moment du contrôle), `constate`, `ecarts` (JSON), `technicien`. Pas de clé étrangère
  vers `equipements` : l'historique survit à une suppression de fiche.
- `inventaire_decouvertes` : matériel non référencé, lien `equipement_id` une fois la fiche créée.
- `inventaire_operations` : journal de chaque campagne.

| Méthode | Route | Rôle |
|---|---|---|
| GET / POST | /inventaire/campagnes | Liste (avec `courante`) / création `{ nom, date_debut, date_fin, perimetre, demarrer }` |
| GET / PUT | /inventaire/campagnes/:id | Tableau de bord (compteurs, par site/famille/type/service, derniers, anomalies, reste à faire, doublons) / modification |
| POST | /inventaire/campagnes/:id/statut/:action | `demarrer`, `pause`, `reprendre`, `terminer` |
| GET | /inventaire/campagnes/:id/equipements | Liste de travail (`statut` = a_faire / inventories / traites / un statut, `site`, `famille`, `type_equipement`, `service`, `utilisateur`, `situation`, `ecarts`, `du`, `au`, `q`, `sort`, `page`) |
| GET | /inventaire/campagnes/:id/recherche?q= | `{ exacts, partiels }` : correspondances exactes d'identifiant séparées |
| GET | /inventaire/campagnes/:id/equipements/:eq | Fiche de contrôle (groupes de doublons, historique des contrôles) |
| POST | /inventaire/campagnes/:id/controles | `{ equipement_id, resultat, constate, observations, motif, zone }` → statut, compteurs, `suivant` |
| POST | /inventaire/campagnes/:id/controles-lot | `{ ids, resultat: reporte \| non_accessible, motif }` |
| POST | /inventaire/controles/:id/ecarts, /resoudre, /observation | Décision `{ champ, decision: corriger \| maintenir }`, résolution, observation |
| GET / POST | /inventaire/campagnes/:id/decouvertes | Liste / déclaration (409 avec `existants` si l'identifiant est connu, `forcer` pour passer outre) |
| PUT / DELETE | /inventaire/decouvertes/:id | Modification / retrait (impossible une fois la fiche créée) |
| POST | /inventaire/decouvertes/:id/fiche | Création de la fiche au Parc (source `inventaire`, sans GLPI) + contrôle conforme |
| GET | /inventaire/campagnes/:id/historique | Opérations de la campagne |
| GET | /inventaire/equipements/:id | Contrôles d'un équipement, toutes campagnes |
| GET | /inventaire/campagnes/:id/export.xlsx, export.csv?liste= | Bilan Excel ; CSV `bilan`, `inventories`, `restants`, `introuvables`, `ecarts`, `decouverts`, `sites`, `categories`, `types` |

Le technicien est l'en-tête `X-Auteur` (nom défini dans Réglages) : un contrôle sans nom est refusé.

## Édition locale (par défaut)

Sans réglage particulier, NexIT est personnel et tourne sur un seul poste :

- `server/config.js` fixe l'écoute sur `127.0.0.1` ; `HOST` est ignoré (avertissement au démarrage).
- `localOnly` (`server/app.js`) refuse (403) toute requête dont l'adresse source n'est pas la boucle
  locale ou dont l'en-tête `Host` n'est pas `localhost`, `127.0.0.1` ou `[::1]` (protection contre le
  DNS rebinding). Pour les écritures, il refuse aussi une requête venue d'une page d'un autre site
  (`Origin` non locale, `Sec-Fetch-Site: cross-site`).
- Aucune connexion sortante : pas d'appel à GLPI, pas de ressource en ligne (polices et scripts servis
  localement). Les échanges avec GLPI passent uniquement par fichiers (CSV, SLK, Excel).
- `DB_PATH` et `BACKUP_DIR` refusent les chemins réseau (`\\serveur\partage`, `//serveur/partage`).
- Pas d'authentification ni de comptes : un seul utilisateur, sur son poste.

Ne pas ajouter de connecteur API GLPI ni de synchronisation : les échanges avec GLPI restent des fichiers.

## Édition réseau (`NEXIT_MODE=reseau`)

À activer explicitement ; guide complet dans `deploiement-reseau/README.md`.

- `server/config.js` : écoute sur `HOST` (0.0.0.0 par défaut) ; comptes lus dans `NEXIT_COMPTES` ou
  `NEXIT_COMPTES_FICHIER`. Sans compte, le serveur refuse de démarrer.
- `server/auth.js` remplace `localOnly` : session par cookie signé (HMAC-SHA256, `HttpOnly`,
  `SameSite=Strict`, `Secure` si `NEXIT_COOKIE_SECURE`), mots de passe en clair ou en empreinte scrypt
  (`npm run mot-de-passe`), 10 échecs de connexion au plus par adresse et par quart d'heure, écritures
  refusées si l'origine diffère. L'en-tête `X-Auteur` est imposé par le serveur (nom du compte).
- Routes : `GET /api/session` (`{ mode, utilisateur }`, aussi en local), `POST /api/connexion`
  `{ nom, mot_de_passe }`, `POST /api/deconnexion`. Sans session : 401 sur `/api`, redirection vers
  `/connexion.html` pour les pages ; `/api/sante` ne renvoie que `{ application, ok }`. `/api/arreter` est refusé.
- Interface : `public/connexion.html` ; `app.js` lit `/api/session`, affiche le compte et remplace
  « Quitter NexIT » par « Se déconnecter » ; `api.js` renvoie vers la connexion sur 401.
- Déploiement : `deploiement-reseau/` (Dockerfile, docker-compose avec proxy Caddy en HTTPS).

## Lanceur Windows (`launcher/`)

`NexIT.exe` est un petit programme C# (.NET Framework 4, présent sur Windows 10 et 11), compilé par
`scripts/build-launcher.js` avec `csc.exe` de Windows : icône `launcher/nexit.ico` (générée depuis les
formes du logo par `launcher/icone.cs`), manifeste `asInvoker` (jamais de droits d'administrateur).

| Commande | Effet |
|---|---|
| `NexIT.exe` (hors dossier installé) | Propose l'installation dans `%LOCALAPPDATA%\NexIT` : copie de `app\` et de `NexIT.exe`, raccourcis Bureau et menu Démarrer, entrée « Applications installées » (HKCU). Une version en cours est arrêtée d'abord. Les données ne sont jamais écrasées ; un ancien dossier `data\` à côté de l'application est repris s'il n'existe encore aucune base. |
| `NexIT.exe` (installé) | Verrou `Local\NexIT-Lanceur-41730` : une seule instance. Sonde `GET /api/sante` (champ `application: "NexIT"`). Si rien ne répond, démarre `app\runtime\node.exe server\index.js` sans fenêtre (`DB_PATH` et `BACKUP_DIR` dans `%LOCALAPPDATA%\NexIT\data`, sortie dans `data\nexit.log`), attend la réponse (60 s au plus), ouvre la fenêtre, puis reste dans la zone de notification. |
| `--quitter` | `POST /api/arreter` (en-tête `X-NexIT: arreter`), attend l'arrêt. |
| `--desinstaller` | Arrête NexIT, supprime l'application, les raccourcis et l'inscription ; garde `data\`. |
| `--installer`, `--silencieux`, `--sans-navigateur` | Installation sans question, sans boîte de dialogue, sans ouvrir de fenêtre (tests). |

La fenêtre est Edge ou Chrome en mode application (`--app`), avec un profil propre à NexIT
(`%LOCALAPPDATA%\NexIT\navigateur`) : « Quitter » ne ferme que les processus de ce profil. Sans Edge ni
Chrome, le navigateur par défaut s'ouvre sur `http://localhost:41730/`.

`POST /api/arreter` arrête le serveur proprement (`server/index.js` : fin des requêtes, base refermée).
Quand le serveur s'arrête, le lanceur ferme la fenêtre NexIT et se termine. Un port 41730 occupé par un
autre programme est signalé par un message clair.

Port par défaut : **41730** (peu utilisé, hors de la plage dynamique de Windows 49152-65535), dans
`server/config.js` et dans la fonction `LirePort` de `NexIT.exe` (constante modifiée le 25/11/2026 :
le code source du lanceur n'étant pas fourni, seule la valeur 3000 → 41730 a été remplacée dans le binaire).
`PORT` (serveur) et `NEXIT_PORT` (lanceur) permettent toujours d'en choisir un autre.

Les variables `NEXIT_PORT`, `NEXIT_RACINE`, `NEXIT_BUREAU`, `NEXIT_MENU` et `NEXIT_SANS_REGISTRE=1`
servent uniquement aux tests du lanceur dans un profil simulé. `NexIT.exe --apercu-installation
fenetre.png` enregistre une image de la fenêtre d'installation ; `NEXIT_ECHELLE_TEST=1.5` simule un
affichage agrandi à 150 % (la fenêtre se dimensionne d'après le texte, jamais en pixels fixes).

Après la création des raccourcis, l'installation prévient l'Explorateur (`SHChangeNotify`) pour que
l'icône NexIT s'affiche aussitôt, sans icône blanche intermédiaire.

## Recentrage sur l'inventaire physique : ajouts techniques

- Aucune modification de schéma : la base existante s'ouvre telle quelle.
- `domain/duplicates.js` : `STRONG` (glpi, serie, inventaire) et `RESOLVING` (distincts, resolu) ; nature `potentiel` quand seuls MAC ou UUID sont partagés.
- `services/duplicateService.js` : `DECISIONS` (verification_manuelle, confirme, distincts, resolu, reporte), décisions écrites dans `decisions_groupes` et dans l'historique de chaque fiche.
- `services/inventaireService.js` : `controler` accepte `etat_constate` (stocké dans `constate.etat_operationnel`, exclu des écarts ; `attendu.situation` garde la valeur GLPI) ; `etatsCompare`, `qualite`, `analysePerimetre`, `anomaliesCampagne` ; feuille Excel et liste CSV `corrections`.
- API : `POST /api/inventaire/analyse` `{perimetre, type}` ; `GET /api/inventaire/campagnes/:id/anomalies?type=exact|potentiel|conflit|incomplet|incoherent` ; `GET /api/inventaire/campagnes/:id/export.csv?liste=corrections`.
- Interface : `public/css/nexit.css`, vues `inv.js`, `campagnes.js`, `anomalies.js`, `fiche.js` ; `echanges.js` exporte `importer()` pour l'import GLPI intégré à la préparation. Les anciennes vues (accueil, parc, pannes, maintenance, journal, qualite, inventaire, machine.js) ne sont plus chargées.
- Tests : `tests/recentrage.test.js` (doublons, décisions, état constaté, exports), `tests/interface.test.js` (imports de l'interface résolus).
