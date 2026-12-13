FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm --prefix server install && npm --prefix client install

COPY . .
RUN npm run build && npm --prefix server prune --omit=dev

ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=384 --dns-result-order=ipv4first"
ENV PORT=3001
EXPOSE 3001

USER node
CMD ["npm", "start"]
