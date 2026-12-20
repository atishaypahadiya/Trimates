# Kerckhoffs fixture. Local only, never built or deployed.
FROM node:22-slim
WORKDIR /app
COPY . .
CMD ["node", "server.js"]
