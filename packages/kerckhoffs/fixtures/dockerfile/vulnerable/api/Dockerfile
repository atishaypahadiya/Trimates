# Kerckhoffs fixture. Local only, never built or deployed.
FROM node:22-slim
ARG NODE_ENV=production
ARG NPM_TOKEN
WORKDIR /app
COPY . .
RUN npm ci --omit=dev
CMD ["node", "server.js"]
