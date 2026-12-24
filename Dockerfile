FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx next build && npx esbuild scripts/setup-db.ts --bundle --platform=node --format=esm --external:pg --external:pg-native --outfile=setup-db.mjs

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=8080
COPY --chown=node:node --from=build /app/.next/standalone ./
COPY --chown=node:node --from=build /app/.next/static ./.next/static
COPY --chown=node:node --from=build /app/public ./public
# The same image can also create the tables: node setup-db.mjs
COPY --chown=node:node --from=build /app/setup-db.mjs ./
COPY --chown=node:node --from=build /app/db ./db
COPY --chown=node:node --from=build /app/data ./data
USER node
CMD ["node", "server.js"]
