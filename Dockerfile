# Production Dockerfile for Coolify (supports both x86_64 and Oracle Cloud ARM64)
FROM oven/bun:1-alpine

WORKDIR /app

# Copy application files (no npm install required — zero external dependencies)
COPY package.json ./
COPY index.html ./
COPY styles ./styles
COPY src ./src
COPY server ./server

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-3000}/health" || exit 1'

CMD ["bun", "run", "server/index.js"]
