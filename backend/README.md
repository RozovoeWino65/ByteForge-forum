# ByteForge API · локальный MVP

## Запуск на Windows

Нужна Java 11 или новее (рекомендуем JDK 21). Проверка: `java -version`. В двух окнах
PowerShell из корня репозитория `ByteForge-forum`:

```powershell
# Окно 1: API (в архиве JAR уже собран)
cd backend
java -jar target/byteforge.jar
```

```powershell
# Окно 2: статический сервер фронтенда. Нужен Node.js с npm.
cd frontend
npm start
```

Откройте **http://localhost:4173**. Файл `index.html` напрямую не открывайте.

## Как менять код

`backend/pom.xml` открывается как Maven-проект в IntelliJ IDEA. Maven отдельно не нужен:
в каталоге `backend` есть wrapper. После правок:

```powershell
.\mvnw.cmd clean package     # компиляция + JUnit + сборка JAR
java -jar target/byteforge.jar
```

Только тесты — `.\mvnw.cmd test`. Тесты фронтенда: `npm ci` и `npm test` в `frontend`.

## Путь одного запроса

1. `frontend/js/api.js` отправляет JSON на `http://localhost:3000/api` (режим `rest`).
2. `Main.java` открывает файловую базу H2 и запускает HTTP-сервер только на loopback.
   `Api.java` выбирает маршрут, разбирает JSON через Gson, проверяет типы и длины полей.
   CORS разрешён для `localhost:4173` и `127.0.0.1:4173`, включая `OPTIONS`.
3. `Store.java` выполняет параметризованные SQL-запросы через JDBC.

## Аутентификация

Вход **по никнейму, без пароля** (учебный режим). `POST /auth/login` ищет пользователя
без учёта регистра и сохраняет исходное написание; если пользователя нет — создаёт его.
Клиент получает случайный токен; в `sessions` хранится его SHA-256 и `user_id`.
При действиях `Api` проверяет `Authorization: Bearer`, а `Store` пишет `user_id` из токена,
а не из тела. Удаление постов/комментариев ограничено условием `author_id = ?`.

## Маршруты (относительно `/api`)

| Маршрут | Результат |
|---|---|
| `POST /auth/login` | 200: `{user, token}`; только никнейм (3–20, латиница/цифры/`_`) |
| `GET /categories` | 200: пять категорий со счётчиком постов |
| `GET /posts` | 200: массив, новые сверху; `?categoryId=`, `?communityId=`, `?sort=top` |
| `POST /posts` | 201: созданный пост; нужен Bearer; можно `communityId` |
| `DELETE /posts/:id` | 200: `{ok, id}`; нужен Bearer владельца; каскад комментариев и голосов |
| `POST /posts/:id/vote` | 200: `{score, upvotes, downvotes, myVote}`; нужен Bearer |
| `GET/POST /posts/:id/comments` | список/добавление комментариев |
| `DELETE /comments/:id` | 200: `{ok,id}`; автор удаляет свой комментарий |
| `GET /communities`, `GET /communities/:id` | список / одно сообщество |
| `POST /communities` | 201: создано; нужен Bearer |
| `POST /communities/:id/join`, `/leave` | 200: сообщество с `isMember`; нужен Bearer |
| `GET /profile` | 200: `{user, postCount, commentCount, posts}`; нужен Bearer |

Точные поля — в [`frontend/API.md`](../frontend/API.md). Ошибки приходят как
`{ "message": "…" }` на русском: 401 — нужен вход, 403 — нет прав, 404 — не найден,
409 — конфликт, 422 — не прошла валидация.

## База

`src/main/resources/schema.sql` создаёт `users`, `categories`, `communities`, `posts`,
`comments`, `post_votes`, `community_members`, `sessions` и заполняет категории.
Таблицы создаются идемпотентно (`CREATE TABLE IF NOT EXISTS` + `ALTER TABLE … ADD COLUMN
IF NOT EXISTS`), поэтому старые базы обновляются при запуске. Рабочая БД — `backend/data/`
(исключена из Git). Полный сброс: остановить сервер, удалить `backend/data`, запустить заново.

## Что проверить перед коммитом

- `GET /api/categories` — пять категорий; `GET /api/posts` — `[]` на свежей базе.
- Войти под ником, создать пост, проголосовать, прокомментировать, проверить «Топ».
- Чужой пост не удаляется (`403`), свой удаляется вместе с комментариями и голосами.
- Создать сообщество, вступить/выйти, открыть страницу сообщества.
- `src/test/java/ru/byteforge/ApiTest.java` проходит (`mvnw.cmd test`).
