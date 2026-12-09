#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "Arquivo .env criado a partir de .env.example. Revise as configurações, se necessário."
fi

if [[ ! -d node_modules ]] || ! node -e "require.resolve('pdf-parse')" >/dev/null 2>&1; then
  npm install
fi

docker compose up -d --wait db
npm run db:deploy
npm run dev
