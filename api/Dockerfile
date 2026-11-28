FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
# Las variables llegan por env_file en el docker-compose (el .env de la raíz).
CMD ["node", "src/servidor.js"]
