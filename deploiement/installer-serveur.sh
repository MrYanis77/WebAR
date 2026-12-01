#!/usr/bin/env bash
# Installation de Mira sur un VPS Ubuntu (ex. Hostinger KVM) : MariaDB, Node.js 24, Nginx et un service
# systemd qui lance l'API (elle sert aussi le site compilé). La base n'est accessible que depuis le
# serveur lui-même (127.0.0.1) : le port 3306 n'est jamais ouvert sur Internet.
#
# Usage, en root, depuis le dossier du projet cloné sur le serveur (ex. /var/www/mira) :
#   sudo bash deploiement/installer-serveur.sh mira-ar.tech
# Le script peut être relancé : il ne recrée ni la base, ni le fichier .env s'ils existent déjà.
set -euo pipefail

DOMAINE="${1:?Usage : sudo bash deploiement/installer-serveur.sh <nom-de-domaine ou IP>}"
DOSSIER="$(cd "$(dirname "$0")/.." && pwd)"
BASE=webar
UTILISATEUR_BDD=webar
SERVICE=mira

if [ "$(id -u)" -ne 0 ]; then
  echo "Lancez ce script en root (sudo)." >&2
  exit 1
fi
cd "$DOSSIER"
echo "==> Projet : $DOSSIER — domaine : $DOMAINE"

echo "==> Paquets système (MariaDB, Nginx, outils)"
apt-get update -y
apt-get install -y mariadb-server nginx curl ca-certificates openssl git

if ! node --version 2>/dev/null | grep -q '^v24'; then
  echo "==> Node.js 24"
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
systemctl enable --now mariadb

# ------------------------------------------------------------------ base de données et .env
if [ ! -f .env ]; then
  echo "==> Base « $BASE » et utilisateur « $UTILISATEUR_BDD » (accès local uniquement)"
  MDP_BDD="$(openssl rand -hex 24)"
  mariadb <<SQL
CREATE DATABASE IF NOT EXISTS \`$BASE\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$UTILISATEUR_BDD'@'localhost' IDENTIFIED BY '$MDP_BDD';
CREATE USER IF NOT EXISTS '$UTILISATEUR_BDD'@'127.0.0.1' IDENTIFIED BY '$MDP_BDD';
ALTER USER '$UTILISATEUR_BDD'@'localhost' IDENTIFIED BY '$MDP_BDD';
ALTER USER '$UTILISATEUR_BDD'@'127.0.0.1' IDENTIFIED BY '$MDP_BDD';
GRANT ALL PRIVILEGES ON \`$BASE\`.* TO '$UTILISATEUR_BDD'@'localhost';
GRANT ALL PRIVILEGES ON \`$BASE\`.* TO '$UTILISATEUR_BDD'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL

  echo "==> Fichier .env (secrets générés, à ne jamais partager)"
  case "$DOMAINE" in
    *[a-zA-Z]*) URL="https://$DOMAINE" ;;  # nom de domaine : HTTPS (Certbot)
    *) URL="http://$DOMAINE" ;;            # adresse IP seule : pas de certificat possible
  esac
  cat > .env <<ENV
NODE_ENV=production
DATABASE_URL="mysql://$UTILISATEUR_BDD:$MDP_BDD@127.0.0.1:3306/$BASE"
API_PORT=3000
DOMAINE_APPLICATION=$URL
URL_FRONT=$URL
DOSSIER_UPLOADS=uploads
SESSION_SECRET=$(openssl rand -hex 32)
CSRF_SECRET=$(openssl rand -hex 32)
ALTCHA_HMAC=$(openssl rand -hex 32)
ALTCHA_HMAC_CLE=$(openssl rand -hex 32)
# Relais SMTP Brevo : compléter l'identifiant, la clé SMTP et l'expéditeur validé dans Brevo.
SMTP_HOTE=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_UTILISATEUR=
SMTP_MOT_DE_PASSE=
MAIL_EXPEDITEUR="Mira <ne-pas-repondre@$DOMAINE>"
DOUBLE_AUTHENTIFICATION=false
ENV
  chmod 600 .env
else
  echo "==> .env déjà présent : conservé"
fi

# Tables : importées seulement si la base est vide (le script SQL supprime les tables existantes).
TABLES="$(mariadb -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$BASE'")"
if [ "$TABLES" = "0" ]; then
  echo "==> Import du schéma (database/montbeliard_webar.sql)"
  mariadb "$BASE" < database/montbeliard_webar.sql
else
  echo "==> La base contient déjà $TABLES tables : schéma non réimporté"
fi

# ------------------------------------------------------------------ application
echo "==> Dépendances et compilation du site"
# --include=dev : tsx, TypeScript et Vite servent au lancement et à la compilation.
npm ci --include=dev
npm run build
mkdir -p uploads

id "$SERVICE" >/dev/null 2>&1 || useradd --system --home-dir "$DOSSIER" --shell /usr/sbin/nologin "$SERVICE"
chown -R "$SERVICE:$SERVICE" "$DOSSIER"

echo "==> Service systemd « $SERVICE »"
cat > "/etc/systemd/system/$SERVICE.service" <<UNIT
[Unit]
Description=Mira — API et site (Node.js)
After=network.target mariadb.service
Requires=mariadb.service

[Service]
Type=simple
User=$SERVICE
WorkingDirectory=$DOSSIER
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable "$SERVICE"
systemctl restart "$SERVICE"

echo "==> Nginx : tout est relayé vers l'API (qui sert aussi le site)"
cat > "/etc/nginx/sites-available/$SERVICE" <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAINE;
    client_max_body_size 110m;            # modèles 3D jusqu'à 100 Mo

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;          # optimisation des modèles 3D
    }
}
NGINX
ln -sf "/etc/nginx/sites-available/$SERVICE" "/etc/nginx/sites-enabled/$SERVICE"
# L'ancien site statique (dist/ copié à la main) ne doit plus répondre à la place de l'API.
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null
  ufw allow 'Nginx Full' >/dev/null
fi

sleep 3
echo
if curl -fsS "http://127.0.0.1:3000/api/v1/public/lieux" >/dev/null; then
  echo "OK : l'API répond et est connectée à la base."
else
  echo "L'API ne répond pas encore : journalctl -u $SERVICE -n 50 --no-pager"
fi
cat <<FIN

Étapes suivantes :
  1. HTTPS (obligatoire pour la caméra et la connexion au back-office) :
       apt-get install -y certbot python3-certbot-nginx
       certbot --nginx -d $DOMAINE --redirect
  2. Premier compte agent :
       cd $DOSSIER && sudo -u $SERVICE npm run creer-agent -- --email prenom.nom@exemple.fr --nom "Prénom Nom"
  3. Vérification : https://$DOMAINE/api/v1/public/lieux doit renvoyer du JSON.
FIN
