CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(40) PRIMARY KEY,
    username VARCHAR_IGNORECASE(32) NOT NULL UNIQUE,
    email VARCHAR(254),
    password_hash VARCHAR(256),
    bio VARCHAR(300),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash VARCHAR(256);
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio VARCHAR(300);
-- Миграция: e-mail для входа и его уникальность (NULL у старых «никнейм-только» аккаунтов допустим).
ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(254);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email);

CREATE TABLE IF NOT EXISTS categories (
    id VARCHAR(24) PRIMARY KEY, title VARCHAR(80) NOT NULL,
    description VARCHAR(200) NOT NULL, position INT NOT NULL
);

CREATE TABLE IF NOT EXISTS communities (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(60) NOT NULL UNIQUE,
    description VARCHAR(500) NOT NULL,
    creator_id VARCHAR(40) NOT NULL REFERENCES users(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title VARCHAR(140) NOT NULL, body VARCHAR(3000) NOT NULL,
    category_id VARCHAR(24) NOT NULL REFERENCES categories(id),
    community_id BIGINT REFERENCES communities(id) ON DELETE SET NULL,
    author_id VARCHAR(40) NOT NULL REFERENCES users(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);
ALTER TABLE posts ADD COLUMN IF NOT EXISTS community_id BIGINT REFERENCES communities(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS posts_category ON posts(category_id);
CREATE INDEX IF NOT EXISTS posts_community ON posts(community_id);

CREATE TABLE IF NOT EXISTS comments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    author_id VARCHAR(40) NOT NULL REFERENCES users(id),
    body VARCHAR(2000) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id, created_at);

CREATE TABLE IF NOT EXISTS post_votes (
    post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id VARCHAR(40) NOT NULL REFERENCES users(id),
    vote_value INT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    PRIMARY KEY(post_id, user_id)
);

CREATE TABLE IF NOT EXISTS community_members (
    community_id BIGINT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    user_id VARCHAR(40) NOT NULL REFERENCES users(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    PRIMARY KEY(community_id, user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash CHAR(64) PRIMARY KEY, user_id VARCHAR(40) NOT NULL REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

MERGE INTO categories (id,title,description,position) KEY(id) VALUES
('general','Общее','Знакомства, правила, объявления',1),
('tech','Технологии','Код, инструменты, железо',2),
('study','Учёба','Проекты, дедлайны, сессия',3),
('games','Игры','Во что играем и на чём',4),
('offtop','Оффтоп','Всё, что не попало в другие разделы',5);

-- Базовый админ (для тестов)
INSERT INTO users (id, username, email)
SELECT 'admin-uuid', 'admin', 'admin@byteforge.test'
WHERE NOT EXISTS (SELECT 1 FROM users WHERE username = 'admin');

-- Тестовые посты для каждой категории
INSERT INTO posts (title, body, category_id, author_id)
SELECT 'Приветствие в Общем', 'Добро пожаловать в ByteForge!', 'general', 'admin-uuid'
WHERE NOT EXISTS (SELECT 1 FROM posts WHERE title = 'Приветствие в Общем');

INSERT INTO posts (title, body, category_id, author_id)
SELECT 'Docker в разработке', 'Как мы докеризировали форум.', 'tech', 'admin-uuid'
WHERE NOT EXISTS (SELECT 1 FROM posts WHERE title = 'Docker в разработке');

INSERT INTO posts (title, body, category_id, author_id)
SELECT 'Сессия не за горами', 'Готовимся к экзаменам.', 'study', 'admin-uuid'
WHERE NOT EXISTS (SELECT 1 FROM posts WHERE title = 'Сессия не за горами');

INSERT INTO posts (title, body, category_id, author_id)
SELECT 'Во что играем?', 'Обсуждаем новинки геймдева.', 'games', 'admin-uuid'
WHERE NOT EXISTS (SELECT 1 FROM posts WHERE title = 'Во что играем?');

INSERT INTO posts (title, body, category_id, author_id)
SELECT 'Оффтоп-тредик', 'Сюда можно писать всё что угодно.', 'offtop', 'admin-uuid'
WHERE NOT EXISTS (SELECT 1 FROM posts WHERE title = 'Оффтоп-тредик');

