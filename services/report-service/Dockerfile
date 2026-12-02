FROM node:20-alpine
WORKDIR /app
COPY services/report-service/package*.json ./
RUN npm install --omit=dev
COPY services/report-service/src ./src
COPY services/shared ./shared
EXPOSE 3105
CMD ["npm", "start"]
