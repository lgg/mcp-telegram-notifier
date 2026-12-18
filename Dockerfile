# Notifier 2.0 runtime — no legacy state store or companion runtime.
FROM node:22.16.0-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chown=node:node src/v2 ./src/v2
COPY --chown=node:node src/security.js src/chatgpt-file.js src/telegram-transport.js src/presentation-preferences.js src/reply-audio.js ./src/
COPY --chown=node:node main.js ./
COPY --chown=node:node scripts/start-v2.mjs scripts/health-check.mjs ./scripts/
RUN mkdir -m 700 /app/notifier-data /app/notifier-telegram-media \
 && chown node:node /app/notifier-data /app/notifier-telegram-media
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --start-interval=2s --retries=3 \
 CMD ["node","scripts/health-check.mjs"]
CMD ["node","main.js"]
