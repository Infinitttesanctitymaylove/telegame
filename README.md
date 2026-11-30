# GARAGE CLUB

Telegram Mini App — игра про коллекционирование и торговлю автомобилями: каталог из 350 машин, контейнеры, рынок, прямые обмены, продажа NPC, витрина, мини-игры, Колесо наград, Season Pass и общий чат.

## Стек
- **Бэкенд:** `garage_club_backend_v1.0` — FastAPI, SQLAlchemy (async + `asyncpg`), PostgreSQL, WebSocket.
- **Фронтенд:** `garage_club_frontend_v1.0` — React, TypeScript, Vite, Tailwind CSS, Framer Motion, Web Audio API.
- **БД:** PostgreSQL 16 + Redis 7 в Docker Compose.

## Локальный запуск (Windows / Git Bash)

1. **Поднять БД (Docker Desktop):**
   ```bash
   cd garage_club_backend_v1.0
   docker compose up -d
   ```

2. **Бэкенд (порт 8080):**
   ```bash
   cd garage_club_backend_v1.0
   source .venv/Scripts/activate
   uvicorn main:app --reload --port 8080
   ```

3. **Фронтенд (порт 5173):**
   ```bash
   cd garage_club_frontend_v1.0
   npm run dev
   ```

## Первичное наполнение БД
```bash
cd garage_club_backend_v1.0
source .venv/Scripts/activate
python seed.py
```

## Перерендер отдельной машины (ComfyUI)
```bash
cd garage_club_backend_v1.0
source .venv/Scripts/activate
python generate_cars_comfy.py --files <image_slug.webp> --seed 9999
```
