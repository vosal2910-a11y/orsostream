FROM node:22-slim

WORKDIR /app

# Install Chromium dependencies for Playwright stream extraction
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm install && npm --prefix server install && npm --prefix client install
RUN npx --prefix server playwright install --with-deps chromium || true

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3001
EXPOSE 3001

CMD ["npm", "start"]
