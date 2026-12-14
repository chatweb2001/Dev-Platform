FROM node:20-slim
WORKDIR /app
COPY server/package*.json server/
RUN cd server && npm install
COPY server server
COPY web web
WORKDIR /app/server
RUN npx tsc
EXPOSE 3000
CMD ["node", "dist/index.js"]
