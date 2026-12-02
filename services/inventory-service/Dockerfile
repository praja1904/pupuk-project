FROM node:20-alpine
WORKDIR /app/services/inventory-service
COPY services/inventory-service/package*.json ./
RUN npm install --omit=dev
COPY services/inventory-service/src ./src
COPY services/shared /app/services/shared
EXPOSE 3001
CMD ["npm", "start"]