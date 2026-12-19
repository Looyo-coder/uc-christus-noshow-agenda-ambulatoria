FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json ./
COPY prisma ./prisma

# The repository has no lockfile. Generate one inside the build, then install from it.
RUN npm install --package-lock-only --ignore-scripts --no-audit --no-fund \
    && npm ci --no-audit --no-fund

COPY tsconfig.json ./
COPY src ./src
COPY scripts/seed-synthetic.ts ./scripts/seed-synthetic.ts

# Use the existing strict NodeNext config; package.json's build script references
# a tsconfig.build.json that is not present in this repository.
RUN ./node_modules/.bin/tsc --project tsconfig.json
RUN ./node_modules/.bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --noUncheckedIndexedAccess --exactOptionalPropertyTypes --noImplicitReturns --noFallthroughCasesInSwitch --esModuleInterop --skipLibCheck scripts/seed-synthetic.ts
RUN ./node_modules/.bin/tsx scripts/seed-synthetic.ts --out-dir /app/synthetic-package
RUN npm prune --omit=dev --no-audit --no-fund

FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    NOSHOW_PACKAGE_DIR=/app/data

RUN addgroup -S appuser && adduser -S -G appuser appuser

COPY --from=builder --chown=appuser:appuser /app/dist ./dist
COPY --from=builder --chown=appuser:appuser /app/node_modules ./node_modules
COPY --from=builder --chown=appuser:appuser /app/package.json ./package.json
COPY --from=builder --chown=appuser:appuser /app/src/ui/index.html ./src/ui/index.html
COPY --from=builder --chown=appuser:appuser /app/synthetic-package ./data

USER appuser
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "dist/src/api/server.js"]
