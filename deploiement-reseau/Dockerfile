# NexIT, édition réseau. À construire depuis la racine du dépôt :
#   docker build -f deploiement-reseau/Dockerfile -t nexit .
# ou, plus simple :  cd deploiement-reseau && docker compose up -d --build
FROM node:24-alpine

ENV NODE_ENV=production \
    NEXIT_MODE=reseau \
    HOST=0.0.0.0 \
    PORT=41730 \
    DB_PATH=/data/inventaire.db \
    BACKUP_DIR=/data/sauvegardes

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server ./server
COPY public ./public
COPY scripts/mot-de-passe.js ./scripts/mot-de-passe.js

# Données (base et sauvegardes) hors de l'image, dans un volume.
RUN mkdir -p /data && chown -R node:node /data
VOLUME ["/data"]
USER node

EXPOSE 41730
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/sante" >/dev/null || exit 1

CMD ["node", "server/index.js"]
