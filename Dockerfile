FROM node:22-slim AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM node:22-slim
# claude CLI: AI features and auth status; config writes go through it too.
RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server/ ./server/
COPY --from=client /app/client/dist ./client/dist
# HOST=0.0.0.0 inside the container only; compose publishes the port on 127.0.0.1.
# The CLI must not self-update inside an image.
ENV HOST=0.0.0.0 PORT=4310 DATA_DIR=/data DISABLE_AUTOUPDATER=1
EXPOSE 4310
CMD ["node", "server/index.js"]
