# Контракт API ByteForge

Базовый URL по умолчанию: `http://localhost:3000/api`. JSON UTF-8. Для приватных операций: `Authorization: Bearer <token>`. Ошибки возвращаются как `{ "message": "..." }`; статусы: 401 — не авторизован, 403 — запрещено, 404 — не найдено, 409 — конфликт, 422 — валидация.

## Авторизация

### `POST /auth/register`
Запрос: `{ "username": "Bogdan", "password": "password123" }`. Ник: 2–24 символа, буквы/цифры/`_`/`-`; пароль: 8–128 символов. Успешный ответ 201: `{ "user": { "id": "u_...", "username": "Bogdan" }, "token": "..." }`.

### `POST /auth/login`
Те же поля; успешный ответ 200 того же формата. Неверный пароль/ник — 401. Пароли хранятся в виде PBKDF2-HMAC-SHA256 хеша с солью. У старых пользователей пароля нет — удалите локальную `backend/data/byteforge.mv.db` перед демонстрацией новой схемы и зарегистрируйте аккаунты снова.

## Категории и посты
- `GET /categories` → `{id,title,description,postCount}[]`.
- `GET /posts?categoryId=tech` (фильтр необязателен) → массив постов, новые сверху. Пост: `{id,title,body,categoryId,author,authorId,createdAt,likeCount}`.
- `POST /posts` (Bearer), `{title,body,categoryId}` → 201, созданный пост.
- `DELETE /posts/:id` (Bearer владельца) → `{ok:true,id}`.

Ограничения постов: заголовок 3–140, текст 1–3000 символов.

## Комментарии
- `GET /posts/:postId/comments` → массив `{id,postId,body,author,authorId,createdAt}`.
- `POST /posts/:postId/comments` (Bearer), `{ "body": "..." }` → 201, созданный комментарий. Текст 1–2000 символов.
- `DELETE /comments/:commentId` (Bearer автора) → `{ok:true,id}`.

## Лайки
- `POST /posts/:postId/like` (Bearer) переключает лайк: повторный вызов снимает его. Ответ `{ "liked": true|false, "likeCount": 0 }`.
- В выдаче постов присутствует `likeCount`. Для состояния пользователя используйте ответ переключения; приватная отметка пока не включена в ленту.

## Сообщества
- `GET /communities` → массив `{id,name,description,creatorId,creator,createdAt}`.
- `POST /communities` (Bearer), `{ "name": "Java", "description": "..." }` → 201, созданное сообщество. Название 2–60 символов, описание до 500; повторяющееся название возвращает 409.

Сообщества пока без членства/подписок, редактирования и удаления. РСЯ не входит в текущий scope.
