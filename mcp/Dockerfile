FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node *.js ./
COPY --chown=node:node panel/ ./panel/
USER node
ENV NODE_ENV=production
CMD ["node", "index.js"]
