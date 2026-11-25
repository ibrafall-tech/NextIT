# NexIT, édition réseau

Le même NexIT, partagé par une équipe : un serveur interne, chaque technicien se connecte depuis son poste
avec son compte. Le nom du compte est enregistré avec chaque contrôle et chaque décision.

![Connexion](../docs/captures/14-connexion-reseau.png)

## Ce qui change par rapport à l'édition locale

| | Locale | Réseau (`NEXIT_MODE=reseau`) |
|---|---|---|
| Écoute | `127.0.0.1` uniquement | `HOST` (`0.0.0.0` par défaut) |
| Accès | sans compte, ce poste seulement | connexion obligatoire (page `/connexion.html`) |
| Auteur des actions | nom saisi sur le poste | compte connecté, imposé par le serveur |
| Bouton du menu | « Quitter NexIT » (arrête le serveur) | « Se déconnecter » ; le serveur ne s'arrête pas depuis l'interface |
| `/api/sante` sans connexion | détail complet | seulement `{ application, ok }` |

Protections : cookie de session signé (HMAC-SHA256), `HttpOnly`, `SameSite=Strict`, `Secure` en HTTPS ;
écritures refusées si elles viennent d'une autre origine ; 10 échecs de connexion au plus par adresse et par
quart d'heure ; mots de passe stockés en empreinte scrypt ; un compte retiré de la configuration perd l'accès
immédiatement. Sans compte configuré, le serveur refuse de démarrer.

## Installation avec Docker (recommandée)

Il faut Docker et Docker Compose sur le serveur.

```bash
git clone https://github.com/ibrafall-tech/NextIT.git
cd NextIT/deploiement-reseau
cp .env.exemple .env        # renseignez NEXIT_HOTE et NEXIT_SECRET
mkdir -p secrets && touch secrets/comptes
```

Créez un compte par technicien (le mot de passe est demandé sans être affiché, 10 caractères au moins) :

```bash
docker compose run --rm --no-deps nexit node scripts/mot-de-passe.js awa
```

Copiez la ligne affichée (`awa:scrypt$…`) dans `secrets/comptes`, une ligne par compte. Démarrage :

```bash
docker compose up -d --build
```

Les postes ouvrent `https://<NEXIT_HOTE>/`. Le proxy Caddy fournit le HTTPS (`tls internal` : certificat de
l'autorité locale de Caddy, à approuver une fois sur les postes, ou remplacez-le par le certificat de votre
entreprise dans `Caddyfile`).

Ajouter ou retirer un compte : modifiez `secrets/comptes`, puis `docker compose restart nexit`.

## Installation sans Docker (Windows Server ou Linux)

```bash
npm ci --omit=dev
```

Variables d'environnement (ou fichier `.env` à la racine) :

```ini
NEXIT_MODE=reseau
HOST=0.0.0.0
PORT=41730
NEXIT_COMPTES_FICHIER=/etc/nexit/comptes     # ou NEXIT_COMPTES=awa:scrypt$...;karim:scrypt$...
NEXIT_SECRET=<longue valeur aléatoire>
NEXIT_COOKIE_SECURE=1                        # dès que NexIT est servi en HTTPS
NEXIT_DERRIERE_PROXY=1                       # si un proxy (Nginx, Caddy, IIS) est devant
DB_PATH=/var/lib/nexit/inventaire.db
BACKUP_DIR=/var/lib/nexit/sauvegardes
```

```bash
npm run mot-de-passe -- awa      # donne la ligne du compte
npm start
```

Mettez un proxy HTTPS devant (Nginx, Caddy, IIS avec ARR) : sans HTTPS, les mots de passe circulent en clair
sur le réseau, et NexIT l'indique au démarrage. Exemple de service systemd :

```ini
[Unit]
Description=NexIT (édition réseau)
After=network.target

[Service]
WorkingDirectory=/opt/nexit
EnvironmentFile=/etc/nexit/nexit.env
ExecStart=/usr/bin/node server/index.js
Restart=on-failure
User=nexit

[Install]
WantedBy=multi-user.target
```

## Variables

| Variable | Rôle | Défaut |
|---|---|---|
| `NEXIT_MODE` | `reseau` pour cette édition | `local` |
| `HOST`, `PORT` | Adresse et port d'écoute | `0.0.0.0`, `41730` |
| `NEXIT_COMPTES` | Comptes `nom:motdepasse` séparés par `;` (empreinte conseillée) | — |
| `NEXIT_COMPTES_FICHIER` | Fichier des comptes, une ligne par compte (prioritaire) | — |
| `NEXIT_SECRET` | Clé de signature des sessions ; sans elle, reconnexion après chaque redémarrage | aléatoire |
| `NEXIT_COOKIE_SECURE` | Cookie réservé au HTTPS | non |
| `NEXIT_DERRIERE_PROXY` | Adresse du client lue dans `X-Forwarded-For` (limitation des échecs) | non |
| `NEXIT_SESSION_HEURES` | Durée d'une session | `12` |
| `DB_PATH`, `BACKUP_DIR`, `BACKUP_KEEP` | Base, sauvegardes quotidiennes, nombre conservé | `data/…`, `14` |

## Sauvegardes et reprise

- NexIT fait une copie par jour dans `BACKUP_DIR` (`VACUUM INTO`, cohérente même en cours d'utilisation) et
  vérifie l'intégrité de la base chaque jour. Avec Docker, elles sont dans le volume `nexit-donnees`.
- Copiez régulièrement ce dossier hors du serveur.
- Paramètres › « Télécharger une sauvegarde » donne une copie à la demande.
- Restaurer : arrêtez NexIT, remplacez `inventaire.db` par une sauvegarde, redémarrez.

Reprendre les données d'une édition locale : copiez `%LOCALAPPDATA%\NexIT\data\inventaire.db` du poste vers
`DB_PATH` (serveur arrêté). Les deux éditions utilisent la même base.

## Limites

- Comptes définis par fichier ou variable (pas d'annuaire LDAP ni d'écran d'administration des comptes).
- Tous les comptes ont les mêmes droits.
- Une seule instance de NexIT par base : ne lancez pas deux serveurs sur le même fichier.
