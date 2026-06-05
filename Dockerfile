# Stage 1 — Build Angular app
FROM node:20-alpine AS builder

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Stage 2 — Production server
FROM node:20-alpine AS runner

WORKDIR /app

# Copy built artifacts
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/status-filters.json ./status-filters.json
COPY --from=builder /app/package.json ./package.json

# Environment variables (override at runtime via K8s Secret/ConfigMap)
ENV PORT=4000
ENV NODE_ENV=production
# Jira credentials for the status page (AgenteGTA account)
# ENV JIRA_URL=https://scanntechuy.atlassian.net
# ENV JIRA_EMAIL=agente-gta@scanntech.com
# ENV JIRA_TOKEN=<set_in_k8s_secret>

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:4000/health || exit 1

CMD ["node", "dist/gta-hub/server/server.mjs"]
