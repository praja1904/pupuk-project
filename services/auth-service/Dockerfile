FROM node:20-alpine
WORKDIR /app
COPY services/auth-service/package*.json ./
RUN npm install --omit=dev
COPY services/auth-service/src ./src
COPY services/shared ./shared
EXPOSE 3100
CMD ["npm", "start"]
