FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
COPY apps/server/package.json apps/server/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production PORT=3001
USER node
EXPOSE 3001
# Server + worker in one container. docker-compose.yml runs them separately.
CMD ["node", "scripts/start.mjs"]
