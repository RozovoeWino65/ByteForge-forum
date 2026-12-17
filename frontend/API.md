# Контракт API для бэкенда

Фронтенд обращается к серверу только из `js/api.js` (`createRestTransport`).
Базовый URL задаётся в `js/config.js` → `API_BASE_URL` (по умолчанию `http://localhost:3000/api`).

**Статус на текущий момент**

| Раздел | Бэкенд | Фронтенд |
| --- | --- | --- |
| Вход по никнейму (без пароля) | ✅ реализовано | ✅ подключено |
| Категории, посты, удаление своих постов | ✅ реализовано | ✅ подключено |
| Голоса (upvote / downvote) | ✅ реализовано | ✅ подключено |
| Комментарии | ✅ реализовано | ✅ подключено |
| Сообщества и вступление | ✅ реализовано | ✅ подключено |
| Профиль (счётчики, свои посты) | ✅ реализовано | ✅ подключено |

Демо без сервера: `?api=mock` (в моке доступен полный набор функций).

**Режимы фронтенда.** `rest` — по умолчанию; `mock` — данные в `localStorage`, сервер не нужен.
Переключается без правки файлов и запоминается:

```
http://localhost:4173/?api=mock     # демо без бэкенда
http://localhost:4173/?api=rest     # вернуться к серверу
http://localhost:4173/?apiBase=http://127.0.0.1:3000/api
```

## Общие правила

- Формат: JSON, `Content-Type: application/json`.
- Авторизация: заголовок `Authorization: Bearer <token>` (токен приходит из `/auth/login`).
- Ошибка: любой не-2xx статус + тело `{ "message": "текст для пользователя" }`.
  Фронтенд показывает `message` как есть, поэтому текст пишется по-русски.
- Коды: `401` — не авторизован, `403` — нет прав, `404` — не найдено, `409` — конфликт, `422` — ошибка валидации.

## Эндпоинты

### `POST /auth/login` — вход по никнейму

Вход только по никнейму, без пароля. Если пользователя с таким ником нет —
аккаунт создаётся автоматически; если есть (без учёта регистра) — выдаётся новая сессия.

```json
// запрос
{ "username": "Artem" }

// 200
{ "user": { "id": "u_…", "username": "Artem", "bio": "", "createdAt": "2026-12-16T10:00:00Z" }, "token": "случайный-токен" }
```

- Валидация никнейма: **3–20 символов, только латинские буквы, цифры и `_`**, уникальность без учёта регистра.
- Неверный формат → `422`.

### `GET /categories`

```json
// 200
[ { "id": "tech", "title": "Технологии", "description": "Код, инструменты, железо", "postCount": 12 } ]
```

### `GET /posts?categoryId=tech&communityId=g_1&sort=top`

Все параметры необязательны. `sort`: `new` (по умолчанию) или `top` (по рейтингу).
Если передан `Authorization`, сервер заполняет `myVote` для зрителя.

```json
// 200
[
  {
    "id": "p_1",
    "title": "Какую БД выбрать для форума",
    "body": "Смотрю в сторону PostgreSQL…",
    "categoryId": "tech",
    "communityId": null,
    "communityName": null,
    "authorId": "u_2",
    "author": "Artem",
    "createdAt": "2026-11-20T09:12:10.084Z",
    "score": 3,
    "upvotes": 4,
    "downvotes": 1,
    "myVote": 0,
    "commentCount": 5
  }
]
```

### `POST /posts` (Bearer)

Автор берётся из токена.

```json
// запрос
{ "title": "Заголовок", "body": "Текст поста", "categoryId": "tech", "communityId": "g_1" }

// 201 — созданный пост в формате выше (communityId можно не передавать)
```

Ограничения: `title` 3–140, `body` 1–3000, `categoryId` существует, `communityId` (если задан) существует.

### `DELETE /posts/:id` (Bearer, только автор)

Удаляет пост. Комментарии и голоса удаляются каскадом (внешние ключи `ON DELETE CASCADE`).
Чужой пост → `403`.

```json
{ "ok": true, "id": "p_1" }
```

### `POST /posts/:id/vote` (Bearer) — голос

```json
// запрос
{ "value": 1 }   // 1 — за, -1 — против, 0 — снять голос

// 200
{ "score": 3, "upvotes": 4, "downvotes": 1, "myVote": 1 }
```

Один пользователь — один голос. Повторный клик по тому же голосу снимает его;
противоположный — переключает. В БД хранится в `post_votes(post_id, user_id, vote_value)`.

### Комментарии

| Маршрут | Ответ |
| --- | --- |
| `GET /posts/:id/comments` | 200: массив, старые сверху |
| `POST /posts/:id/comments` (Bearer) | 201: созданный комментарий |
| `DELETE /comments/:id` (Bearer, только автор) | 200: `{ok, id}`; чужой — 403 |

```json
{ "id": "c_1", "postId": "p_1", "body": "Текст", "author": "Artem", "authorId": "u_2", "createdAt": "2026-11-20T10:00:00Z" }
```

Ограничения: `body` 1–2000; пустой текст → `422`.

### Сообщества

| Маршрут | Ответ |
| --- | --- |
| `GET /communities` | 200: массив, новые сверху |
| `GET /communities/:id` | 200: одно сообщество |
| `POST /communities` (Bearer) | 201: создано (создатель сразу участник); дубль названия — 409 |
| `POST /communities/:id/join` (Bearer) | 200: сообщество с `isMember: true` |
| `POST /communities/:id/leave` (Bearer) | 200: сообщество с `isMember: false` |

```json
{
  "id": "g_1",
  "name": "Java и JVM",
  "description": "Про Spring, Maven и всё, что крутится на JVM",
  "creator": "Artem",
  "creatorId": "u_2",
  "createdAt": "2026-11-20T09:00:00Z",
  "memberCount": 3,
  "postCount": 7,
  "isMember": true
}
```

Ограничения: название 2–60 символов (уникальное без учёта регистра), описание 1–500 символов (обязательное).

### `GET /profile` (Bearer) — профиль текущего пользователя

```json
{
  "user": { "id": "u_2", "username": "Artem", "bio": "", "createdAt": "2026-11-20T09:00:00Z" },
  "postCount": 5,
  "commentCount": 12,
  "posts": [ /* посты пользователя в формате поста */ ]
}
```

## Соответствие коду

| Метод клиента (`createApi`) | HTTP |
| --- | --- |
| `api.login({ username })` | `POST /auth/login` |
| `api.listCategories()` | `GET /categories` |
| `api.listPosts({ categoryId, communityId, sort })` | `GET /posts` |
| `api.createPost({ title, body, categoryId, communityId }, session)` | `POST /posts` |
| `api.deletePost(id, session)` | `DELETE /posts/:id` |
| `api.votePost(id, value, session)` | `POST /posts/:id/vote` |
| `api.listComments(postId)` | `GET /posts/:id/comments` |
| `api.createComment({ postId, body }, session)` | `POST /posts/:id/comments` |
| `api.deleteComment(id, session)` | `DELETE /comments/:id` |
| `api.listCommunities(session)` | `GET /communities` |
| `api.getCommunity(id, session)` | `GET /communities/:id` |
| `api.createCommunity({ name, description }, session)` | `POST /communities` |
| `api.joinCommunity(id, session)` | `POST /communities/:id/join` |
| `api.leaveCommunity(id, session)` | `POST /communities/:id/leave` |
| `api.getProfile(session)` | `GET /profile` |

## Известные ограничения

- `GET /posts/:id` отсутствует — детальная страница берёт пост из `GET /posts`.
- Вход без пароля — учебный режим: любой, кто введёт существующий ник, получит сессию.
- CORS: разрешены только `http://localhost:4173` и `http://127.0.0.1:4173`.
