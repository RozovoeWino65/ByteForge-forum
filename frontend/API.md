# Контракт API для бэкенда

Фронтенд обращается к серверу только из `js/api.js` (`createRestTransport`).
Базовый URL задаётся в `js/config.js` → `API_BASE_URL` (по умолчанию `http://localhost:3000/api`).

**Статус**

| Раздел | Бэкенд | Фронтенд |
| --- | --- | --- |
| Регистрация (ник + e-mail + пароль) | ✅ | ✅ |
| Вход по e-mail + пароль | ✅ | ✅ |
| Категории, посты, удаление своих постов | ✅ | ✅ |
| Голоса (up/down), сортировка «Топ» | ✅ | ✅ |
| Комментарии | ✅ | ✅ |
| Сообщества и вступление | ✅ | ✅ |
| Профиль (счётчики, свои посты) | ✅ | ✅ |

Демо без сервера: `?api=mock`.

**Режимы фронтенда.** `rest` — по умолчанию; `mock` — данные в `localStorage`.
Переключение: `?api=mock` / `?api=rest` / `?apiBase=…` (запоминается).

## Общие правила

- Формат: JSON, `Content-Type: application/json`.
- Авторизация: `Authorization: Bearer <token>` из `/auth/register` или `/auth/login`.
- Ошибка: не-2xx + `{ "message": "текст по-русски" }`.
- Коды: `401` — не авторизован / неверные данные входа, `403` — нет прав, `404` — не найдено, `409` — занятый ник/почта/название, `422` — валидация.

## Аутентификация

### `POST /auth/register` — 201

```json
{ "username": "Artem", "email": "Artem@Example.com", "password": "secret123", "confirm": "secret123" }

// 201
{ "user": { "id": "u_…", "username": "Artem", "email": "artem@example.com", "bio": "", "createdAt": "…" }, "token": "…" }
```

- Никнейм: 3–20, латиница/цифры/`_`, уникален без учёта регистра.
- E-mail: приводится к нижнему регистру, уникален.
- Пароль: 6–128 символов, `confirm` должен совпадать. Хранится как PBKDF2-SHA256 (120 000 итераций) — не в открытом виде.
- Пароль/хеш никогда не возвращаются клиенту.
- «Старые» аккаунты (до миграции, без e-mail/пароля) не ломаются: регистрация с их никнеймом
  «подключает» e-mail и пароль к существующему пользователю, сохраняя id, посты и комментарии.

### `POST /auth/login` — 200

```json
{ "email": "artem@example.com", "password": "secret123" }
```

Неверная почта или пароль → `401` с одинаковым текстом «Неверный e-mail или пароль»
(не раскрываем, какое поле ошибочно).

## Остальные эндпоинты

| Маршрут | Ответ |
| --- | --- |
| `GET /categories` | массив с `postCount` |
| `GET /posts?categoryId=&communityId=&sort=new\|top` | массив постов; при Bearer заполняется `myVote` |
| `POST /posts` (Bearer) | 201 пост (`title` 3–140, `body` 1–3000, `communityId` опционален) |
| `DELETE /posts/:id` (Bearer, автор) | `{ok, id}`; каскад комментариев и голосов; чужой — 403 |
| `POST /posts/:id/vote` (Bearer) | `{score, upvotes, downvotes, myVote}`; value 1/-1/0 |
| `GET/POST /posts/:id/comments` | список (старые сверху) / 201 комментарий (body 1–2000) |
| `DELETE /comments/:id` (Bearer, автор) | `{ok, id}` |
| `GET /communities`, `GET /communities/:id` | массив / одно; `memberCount`, `postCount`, `isMember` |
| `POST /communities` (Bearer) | 201 (создатель — участник); дубль названия — 409 |
| `POST /communities/:id/join\|leave` (Bearer) | 200 с `isMember` |
| `GET /profile` (Bearer) | `{user, postCount, commentCount, posts}` |

Формат поста: `{id: "p_N", title, body, categoryId, communityId|null, communityName|null, authorId, author, createdAt, score, upvotes, downvotes, myVote, commentCount}`.

## Известные ограничения

- `GET /posts/:id` отсутствует — детальная страница берёт пост из `GET /posts`.
- Токены не истекают; выход на фронте очищает локальную сессию.
- CORS: разрешены `http://localhost:4173` и `http://127.0.0.1:4173`.
