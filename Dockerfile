# Production Cloud Run image for K&N's GP Poultry Farms LMS Express Backend (server.ts)
FROM node:22-alpine AS base

WORKDIR /app

# Install production runtime dependencies + tsx for executing TypeScript server entry point
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && \
    npm install --no-save --no-audit --no-fund tsx && \
    npm cache clean --force

# Copy only the files required by the backend server (never copy secrets, backups, or tests)
COPY server.ts tsconfig.json firebase-applet-config.json ./
COPY server ./server
COPY src/types.ts src/constants.ts ./src/
COPY src/utils ./src/utils
COPY public/view.html ./public/view.html

ENV NODE_ENV=production
ENV PORT=8080

# Run as non-root user provided by node:22-alpine
USER node

EXPOSE 8080

CMD ["node", "--import", "tsx", "server.ts"]
