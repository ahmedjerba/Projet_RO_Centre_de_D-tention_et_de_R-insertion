FROM node:22-alpine

WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm install

COPY frontend .

EXPOSE 5173

CMD ["npm", "start", "--", "--host", "0.0.0.0"]
