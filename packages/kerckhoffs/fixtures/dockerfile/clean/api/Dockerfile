# Kerckhoffs fixture. Local only, never built or deployed.
FROM node:22-slim
ARG NODE_ENV=production
# The npm token comes in as a build secret, below.
WORKDIR /app
COPY . .
RUN --mount=type=secret,id=NPM_TOKEN,env=NPM_TOKEN npm ci --omit=dev
CMD ["node", "server.js"]
