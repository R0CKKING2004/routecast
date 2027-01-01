FROM node:24-slim AS build
WORKDIR /src
COPY package*.json ./
RUN npm ci
COPY main.jsx style.css ./
RUN npm run build
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py index.html ./
COPY --from=build /src/bundle* ./
EXPOSE 8000
CMD ["sh","-c","exec gunicorn app:application --bind 0.0.0.0:${PORT:-8000} --workers 2 --threads 4 --timeout 150"]
