FROM node:20-alpine
WORKDIR /app
COPY services/master-data-service/package*.json ./
RUN npm install --omit=dev
COPY services/master-data-service/src ./src
COPY services/shared ./shared
EXPOSE 3101
CMD ["npm", "start"]
