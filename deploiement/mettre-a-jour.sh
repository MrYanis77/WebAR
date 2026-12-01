#!/usr/bin/env bash
# Mise à jour de Mira sur le serveur : dernière version du code, dépendances, compilation, redémarrage.
# La base et les fichiers importés (uploads/) ne sont pas touchés.
# Usage, en root, depuis le dossier du projet : sudo bash deploiement/mettre-a-jour.sh
set -euo pipefail
cd "$(dirname "$0")/.."
git config --global --add safe.directory "$(pwd)" 2>/dev/null || true
git pull --ff-only
npm ci --include=dev
npm run build
chown -R mira:mira .
systemctl restart mira
sleep 3
systemctl --no-pager --lines=5 status mira
