FROM python:3.12-slim AS api
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd -u 10001 --create-home monitor
COPY agent_auth.py monitor_fetcher.py ./
COPY backend/ ./backend/
USER 10001
EXPOSE 8000
CMD ["python","-m","uvicorn","backend.api:app","--host","0.0.0.0","--port","8000","--workers","1","--ws-max-size","8192"]

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY index.html vite.config.ts tsconfig*.json tailwind.config.js postcss.config.js ./
COPY src/ ./src/
RUN VITE_MONITOR_SOURCE=api npm run build

FROM nginx:1.28-alpine AS web
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
