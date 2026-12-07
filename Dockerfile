FROM node:22-bookworm-slim AS build
WORKDIR /workspace
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/dashboard/package.json apps/dashboard/package.json
RUN npm ci --workspace=@earth-on-trial/api
COPY apps/api apps/api
RUN ./node_modules/.bin/tsc --project apps/api/tsconfig.json --outDir apps/api/dist

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /workspace
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/dashboard/package.json apps/dashboard/package.json
RUN npm ci --omit=dev --workspace=@earth-on-trial/api && npm cache clean --force
COPY --from=build /workspace/apps/api/dist/src apps/api/dist/src
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/src/server.js"]
