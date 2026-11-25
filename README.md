# NexIT

**Inventaire · Contrôle · Suivi**: l'inventaire physique du parc informatique, à côté de GLPI.

NexIT part de la liste GLPI (export CSV, SLK ou Excel), guide le technicien sur le terrain zone par zone
(scan ou recherche, constat, écarts), repère les doublons et les fiches incomplètes, puis produit le bilan
et les **corrections à reporter dans GLPI**. GLPI reste la référence : NexIT ne s'y connecte jamais et ne
le modifie pas, les échanges passent par fichiers.

![Vue d'ensemble d'une campagne](docs/captures/01-accueil.png)

> Toutes les captures montrent des **données fictives** (`exemples/glpi-demo.csv`, `npm run demo`).

## Deux façons de l'utiliser

| | Édition locale (par défaut) | Édition réseau |
|---|---|---|
| Pour | un technicien, sur son poste Windows | une équipe, sur un serveur interne |
| Installation | `NexIT.zip` : double-clic sur `NexIT.exe`, sans droits d'administrateur | Docker (`deploiement-reseau/`) ou Node.js |
| Accès | `http://localhost:41730`, ce poste seulement | `https://nexit.votre-domaine`, depuis les postes du réseau |
| Comptes | aucun : le nom du technicien est demandé | connexion obligatoire, un compte par technicien |
| Données | `%LOCALAPPDATA%\NexIT\data` | volume `/data` du serveur |

L'édition réseau est le même logiciel avec `NEXIT_MODE=reseau` : voir [deploiement-reseau/README.md](deploiement-reseau/README.md).

## Fonctionnement

1. **Préparer une campagne** : nom, technicien, périmètre (zones), liste de référence (liste actuelle ou
   nouvel export GLPI), analyse des doublons et des fiches incomplètes, démarrage.
2. **Inventorier** : choisir un type puis une zone, scanner ou taper un identifiant (N° de série, **code immo**,
   nom…). La fiche de contrôle compare ce qui est enregistré et ce qui est constaté, en direct.
3. **Décider** : chaque écart est corrigé dans la fiche ou maintenu ; les doublons sont comparés côte à côte.
   Rien n'est fusionné ni modifié sans décision explicite, et tout est tracé.
4. **Faire le bilan** : avancement par zone, type, service ; exports Excel et CSV ; « Corrections pour GLPI ».

| | |
|---|---|
| ![Inventorier : zones](docs/captures/03-inventorier-zones.png) | ![Inventorier : liste d'une zone](docs/captures/04-inventorier-liste.png) |
| **Inventorier** : avancement par zone (les lieux GLPI sont affichés lisiblement) | **Liste de travail** : N° de série, code immo, statut ; « Conforme » en deux clics |
| ![Fiche de contrôle](docs/captures/05-fiche-de-controle.png) | ![Recherche](docs/captures/06-recherche.png) |
| **Fiche de contrôle** : code immo en avant, écarts à décider | **Recherche partout** (`/` ou `Ctrl+K`, ou scan direct) |
| ![Doublons](docs/captures/07-a-examiner-doublons.png) | ![Bilan](docs/captures/09-bilan.png) |
| **À examiner** : doublons comparés côte à côte, décision tracée | **Bilan** : inventaire physique, état constaté face à GLPI, qualité des données |
| ![Préparation](docs/captures/12-preparation.png) | ![Connexion (édition réseau)](docs/captures/14-connexion-reseau.png) |
| **Préparer une campagne** en 4 étapes | **Édition réseau** : connexion par compte |

Toutes les captures : [docs/captures](docs/captures).

### Points forts

- **Correspondances exactes uniquement** pour les doublons (N° de série, d'inventaire, UUID, MAC, ID GLPI) :
  pas de score, pas de rapprochement approximatif. Valeurs génériques (`N/A`, `To be filled by O.E.M.`) ignorées.
- **Code immo** : la colonne GLPI « Usager numéro » est reprise comme code immo ; `0001234` et `1234` désignent
  le même code, à la recherche comme au contrôle.
- **Import GLPI contrôlé** : encodage et séparateur détectés, statuts et types libres traduits (et mémorisés),
  lieux de sortie (REBUT, Cession, PERDU…) non confondus avec des zones, écarts affichés avant toute mise à jour.
- **Deux statuts indépendants** : la situation de la machine (production, panne, stock…) et son statut
  d'inventaire (conforme, écart, introuvable…). Un contrôle ne modifie jamais la fiche sans décision.
- **Local, sans dépendance externe** : SQLite intégré à Node.js, aucune ressource en ligne, sauvegarde quotidienne
  automatique et contrôle d'intégrité.

## Essayer avec les données de démonstration

Il faut [Node.js](https://nodejs.org) 22.13 ou plus récent.

```bash
npm install
npm run demo
```

Ouvrez http://localhost:41731 : 133 équipements fictifs, une campagne en cours (contrôles, écarts,
introuvables, équipements découverts) et une campagne terminée. `npm run demo -- --reset` repart de zéro.

## Développement

```bash
npm install
npm start          # édition locale sur http://localhost:41730 (données dans data/)
npm run dev        # idem, redémarre à chaque modification
npm test           # règles métier et API (mode local et réseau)
npm run captures   # refait docs/captures à partir de la démonstration (Chrome ou Edge requis)
npm run package    # Windows : construit dist/NexIT.zip (lanceur, moteur Node.js, dépendances)
```

| Dossier | Contenu |
|---|---|
| `server/` | API Express 5, SQLite (`node:sqlite`), règles métier pures dans `server/domain/` |
| `public/` | Interface en HTML, CSS et modules JavaScript, sans framework ni étape de construction |
| `docs/` | [Fonctionnel](docs/FONCTIONNEL.md), [technique](docs/TECHNIQUE.md), [interface](docs/INTERFACE.md), captures |
| `exemples/` | Export GLPI fictif (`npm run demo -- --csv` le régénère) |
| `launcher/` | `NexIT.exe` (lanceur Windows : installation par utilisateur, icône, zone de notification) et son mode d'emploi |
| `deploiement-reseau/` | Édition réseau : Docker, proxy HTTPS, guide |
| `scripts/` | Démonstration, captures, empreinte de mot de passe, construction du zip |
| `tests/` | Tests `node:test` |

Configuration : fichier `.env` facultatif (voir `.env.example`). Port par défaut **41730**.

## Données et confidentialité

Le dépôt ne contient **aucune donnée réelle** : `.gitignore` exclut les bases (`*.db`), les exports (`*.csv`,
sauf la démonstration), les fichiers `.env` et le dossier `data/`. Les noms, numéros de série et codes des
exemples sont inventés.

## Limites connues

- L'export GLPI est lu par fichier : pas de synchronisation automatique (choix volontaire).
- Les doublons ne sont rapprochés que sur des identifiants identiques : une faute de frappe n'est pas détectée.
- Le lanceur Windows est fourni compilé (`launcher/NexIT.exe`) ; son port par défaut est 41730, modifiable par
  la variable `NEXIT_PORT`.
