FROM node:20-alpine
WORKDIR /app/services/sales-service
COPY services/sales-service/package*.json ./
RUN npm install --omit=dev
COPY services/sales-service/src ./src
COPY services/shared /app/services/shared
EXPOSE 3000
CMD ["npm", "start"]
