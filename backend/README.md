# ByteForge API · локальный MVP

## Запуск на Windows

Нужна Java 11+ (рекомендуем JDK 21). В двух окнах PowerShell из `ByteForge-forum`:

```powershell
cd backend
.mvnw.cmd clean package      # соберёт JAR и прогонит тесты
java -jar target/byteforge.jar
```

```powershell
cd frontend
npm start                     # http://localhost:4173
```

## Аутентификация (e-mail + пароль)

- `POST /auth/register` — никнейм (3–20, латиница/цифры/`_`), e-mail (уникальный, в нижнем регистре),
  пароль (6–128, с подтверждением). Пароль хранится как **PBKDF2-HMAC-SHA256** (120 000 итераций, соль).
- `POST /auth/login` — e-mail + пароль. Неверные данные → `401` «Неверный e-mail или пароль» (generic).
- Клиент получает случайный токен; в `sessions` хранится его SHA-256 и `user_id`.
  Все действия проверяют `Authorization: Bearer`; `Store` пишет `user_id` из токена, а не из тела.

**Обратная совместимость.** Старые аккаунты (эпоха входа по никнейму) имеют ник и контент, но
без e-mail/пароля. Если такой пользователь регистрируется с тем же ником, он «подключает» e-mail
и пароль к существующей записи — `id`, посты и комментарии сохраняются. Ничего не удаляется.

## Маршруты (относительно `/api`)

| Маршрут | Результат |
|---|---|
| `POST /auth/register` | 201: `{user, token}` |
| `POST /auth/login` | 200: `{user, token}` |
| `GET /categories` | категории со `postCount` |
| `GET /posts` | `?categoryId=`, `?communityId=`, `?sort=top`; при Bearer — `myVote` |
| `POST /posts` (Bearer) | 201 пост |
| `DELETE /posts/:id` (Bearer, автор) | `{ok,id}`, каскад комментариев и голосов |
| `POST /posts/:id/vote` (Bearer) | `{score,upvotes,downvotes,myVote}` |
| `GET/POST /posts/:id/comments` | список / создание |
| `DELETE /comments/:id` (Bearer, автор) | `{ok,id}` |
| `GET /communities`, `GET /communities/:id` | список / одно |
| `POST /communities`, `…/:id/join|leave` (Bearer) | создание / участие |
| `GET /profile` (Bearer) | `{user, postCount, commentCount, posts}` |

Точные поля — в [`frontend/API.md`](../frontend/API.md).

## База

`src/main/resources/schema.sql` создаёт `users` (id, username, email, password_hash, bio, created_at),
`categories`, `communities`, `posts`, `comments`, `post_votes`, `community_members`, `sessions`.
Схема идемпотентна (`CREATE TABLE IF NOT EXISTS` + `ALTER TABLE … ADD COLUMN IF NOT EXISTS`), так что
старые БД мигрируются при запуске; добавляется уникальный индекс `users_email`. Рабочая БД — `backend/data/`.

## Тесты

`.\mvnw.cmd test` — `ApiTest` (регистрация/вход, валидация, обратная совместимость легаси-аккаунтов,
посты, голоса, комментарии, сообщества, профиль, CORS, сохранность после рестарта).
