# Kerckhoffs fixture. Local only, never built or deployed.
FROM node:22-slim AS build
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
WORKDIR /app
COPY package.json ./
COPY .env.production ./
COPY src ./src
RUN npm run build
FROM node:22-slim
COPY --from=build /app/.next ./.next
