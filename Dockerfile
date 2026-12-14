FROM node:22-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --chown=node:node main.js app.js ./
COPY --chown=node:node src ./src
COPY --chown=node:node scripts/health-check.mjs ./scripts/

RUN mkdir -m 700 /app/notifier-upload-spool /app/notifier-telegram-media \
 && chown node:node /app/notifier-upload-spool /app/notifier-telegram-media
# Private to this container; never mount or share this spool across instances.
ENV NOTIFIER_UPLOAD_EXCLUSIVE_SPOOL=/app/notifier-upload-spool
USER node
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --start-interval=2s --retries=3 \
  CMD ["node", "scripts/health-check.mjs"]

CMD ["node", "main.js"]
