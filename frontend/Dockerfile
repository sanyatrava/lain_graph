# этап 1: сборка фронта

FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build


# этап 2: раздача через Nginx
FROM nginx:alpine

# копируем файлы из первого этапа
COPY --from=builder /app/dist /usr/share/nginx/html

# копируем конфиг nginx для проксирования "/api"
COPY nginx.conf /etc/nginx/conf.d/default.conf

# выводим на 80 порт
EXPOSE 80
CMD [ "nginx", "-g", "daemon off;" ]