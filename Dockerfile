# Stage 1: Build Roxy workspace
FROM node:22-bookworm-slim AS builder

WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/catalog/package.json ./packages/catalog/package.json
COPY packages/core/package.json ./packages/core/package.json
COPY packages/web/package.json ./packages/web/package.json
COPY packages/cli/package.json ./packages/cli/package.json

RUN npm ci

COPY packages ./packages
RUN npm run build

# Stage 2: Runtime with Node/npx + Python3/uvx pre-installed for 1-click stdio MCPs
FROM node:22-bookworm-slim AS runner

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    python3-venv \
    curl \
    ca-certificates \
    git \
  && curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR="/usr/local/bin" sh \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/packages/cli/package.json ./packages/cli/package.json
COPY --from=builder /app/packages/cli/dist ./packages/cli/dist
COPY --from=builder /app/node_modules ./node_modules

ENV NODE_ENV=production
ENV ROXY_HOST=0.0.0.0
ENV ROXY_PORT=4123
ENV ROXY_DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 4123

CMD ["node", "packages/cli/dist/bin.js", "--no-open"]
