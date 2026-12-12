FROM node:24-bookworm-slim AS frontend
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src/ ./src/
COPY site/index.html site/styles.css site/fuji.webp ./site/
COPY site/photos/ ./site/photos/
RUN npm run build

FROM caddy:2.10.2 AS reverse-proxy

FROM python:3.12-slim-bookworm
WORKDIR /app
COPY --from=reverse-proxy /usr/bin/caddy /usr/local/bin/caddy
COPY --from=frontend /build/site ./site/
COPY scripts/serve.py scripts/validate.py ./scripts/
COPY worker/migrations/0002_ideas.sql worker/migrations/0003_checklist.sql worker/migrations/0004_activity_preferences.sql worker/migrations/0006_training_and_activity_states.sql ./worker/migrations/
COPY deploy/Caddyfile deploy/render-start.sh ./deploy/
EXPOSE 10000
CMD ["bash", "deploy/render-start.sh"]
