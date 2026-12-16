# syntax=docker/dockerfile:1
# Anbot pay proxy — zero third-party dependencies, Node 20 Alpine.
# Build context is the pay/ directory:
#   docker build -f pay/Dockerfile -t anbot-pay:local ./pay

FROM node:20-alpine

ENV NODE_ENV=production \
    STORE_DIR=/data \
    HOST=0.0.0.0 \
    PORT=8090

WORKDIR /app

COPY package.json ./
COPY src/ ./src/

RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8090)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/index.mjs"]
