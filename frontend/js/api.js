/**
 * ByteForge — слой доступа к данным (API-клиент).
 *
 * Это единственное место, где фронтенд «разговаривает с сервером».
 * Поддерживаются два режима:
 *
 *   mode: 'mock' — данные хранятся в localStorage браузера (бэкенда ещё нет);
 *   mode: 'rest' — обычные HTTP-запросы к REST API бэкенда.
 *
 * Публичный интерфейс в обоих режимах одинаковый:
 *   login(), listCategories(), listPosts(), createPost(), deletePost(),
 *   listComments(), createComment(), deleteComment(),
 *   toggleLike(), listCommunities(), createCommunity()
 * Поэтому переключение на реальный бэкенд = одна строка в js/config.js.
 *
 * Комментарии, лайки и сообщества — расширения: в режиме rest они доступны,
 * только когда маршруты реализованы на сервере (флаг EXTENSIONS в config.js).
 *
 * Модуль не зависит от DOM и от браузера: хранилище передаётся снаружи,
 * поэтому его можно тестировать в Node.js (см. tests/).
 */

const DB_KEY = 'byteforge:db';
/** 2 — добавлены комментарии, лайки и сообщества (старая база пересоздаётся). */
const DB_VERSION = 2;

/** Ограничения полей — используются и в валидации, и в подсчёте символов в UI. */
export const LIMITS = {
  username: { min: 2, max: 24 },
  password: { min: 8, max: 128 },
  title: { min: 3, max: 140 },
  body: { min: 1, max: 3000 },
  /** На бэкенде VARCHAR(2000), ограничение в Api.java — 1..2000. */
  comment: { min: 1, max: 2000 },
  /** На бэкенде: название 2..60, описание до 500. */
  community: { nameMin: 2, nameMax: 60, descriptionMax: 500 },
};

/** Категории форума по умолчанию. */
export const DEFAULT_CATEGORIES = [
  { id: 'general', title: 'Общее', description: 'Знакомства, правила, объявления' },
  { id: 'tech', title: 'Технологии', description: 'Код, инструменты, железо' },
  { id: 'study', title: 'Учёба', description: 'Проекты, дедлайны, сессия' },
  { id: 'games', title: 'Игры', description: 'Во что играем и на чём' },
  { id: 'offtop', title: 'Оффтоп', description: 'Всё, что не попало в другие разделы' },
];

/** Ошибка API. status — как у HTTP-ответа (0 = сервер недоступен). */
export class ApiError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/* ------------------------------------------------------------------ */
/* Валидация                                                           */
/* ------------------------------------------------------------------ */

const USERNAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u;

export function validateUsername(value) {
  const name = String(value ?? '').trim();
  if (!name) throw new ApiError('Введите никнейм', 422);
  if (name.length < LIMITS.username.min) {
    throw new ApiError(`Никнейм короче ${LIMITS.username.min} символов`, 422);
  }
  if (name.length > LIMITS.username.max) {
    throw new ApiError(`Никнейм длиннее ${LIMITS.username.max} символов`, 422);
  }
  if (!USERNAME_RE.test(name)) {
    throw new ApiError('В никнейме можно использовать буквы, цифры, «_» и «-»', 422);
  }
  return name;
}

export function validatePassword(value) {
  const password = String(value ?? '');
  if (!password) throw new ApiError('Введите пароль', 422);
  if (password.length < LIMITS.password.min) {
    throw new ApiError(`Пароль должен содержать от ${LIMITS.password.min} до ${LIMITS.password.max} символов`, 422);
  }
  if (password.length > LIMITS.password.max) {
    throw new ApiError(`Пароль должен содержать от ${LIMITS.password.min} до ${LIMITS.password.max} символов`, 422);
  }
  return password;
}

export function validateTitle(value) {
  const title = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!title) throw new ApiError('Введите заголовок поста', 422);
  if (title.length < LIMITS.title.min) {
    throw new ApiError(`Заголовок короче ${LIMITS.title.min} символов`, 422);
  }
  if (title.length > LIMITS.title.max) {
    throw new ApiError(`Заголовок длиннее ${LIMITS.title.max} символов`, 422);
  }
  return title;
}

export function validateBody(value) {
  const body = String(value ?? '').trim();
  if (body.length < LIMITS.body.min) throw new ApiError('Напишите текст поста', 422);
  if (body.length > LIMITS.body.max) {
    throw new ApiError(`Текст поста длиннее ${LIMITS.body.max} символов`, 422);
  }
  return body;
}

export function validateComment(value) {
  const text = String(value ?? '').trim();
  if (!text) throw new ApiError('Напишите комментарий', 422);
  if (text.length > LIMITS.comment.max) {
    throw new ApiError(`Длина комментария — от 1 до ${LIMITS.comment.max} символов`, 422);
  }
  return text;
}

export function validateCommunityName(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new ApiError('Введите название сообщества', 422);
  if (name.length < LIMITS.community.nameMin || name.length > LIMITS.community.nameMax) {
    throw new ApiError(
      `Название сообщества: от ${LIMITS.community.nameMin} до ${LIMITS.community.nameMax} символов`,
      422,
    );
  }
  return name;
}

export function validateCommunityDescription(value) {
  const description = String(value ?? '').trim();
  if (description.length > LIMITS.community.descriptionMax) {
    throw new ApiError(
      `Описание длиннее ${LIMITS.community.descriptionMax} символов`,
      422,
    );
  }
  return description;
}

function requireSession(session) {
  const username = session?.user?.username;
  if (!username) throw new ApiError('Нужно войти в аккаунт', 401);
  return username;
}

/** Ошибка для возможностей, которых ещё нет на сервере. */
function unavailable(what) {
  return new ApiError(`${what}: серверный API ещё не готов`, 501);
}

/* ------------------------------------------------------------------ */
/* Утилиты                                                             */
/* ------------------------------------------------------------------ */

let idCounter = 0;
function createId(prefix = 'id') {
  idCounter += 1;
  const random =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}${idCounter}`;
}

/** Демо-пароль сид-пользователей (в мок-режиме). */
const SEED_PASSWORD = 'demo-12345';

/**
 * PBKDF2-SHA256, 120 000 итераций — как на бэкенде (Store.passwordHash).
 * Пароль в открытом виде в localStorage не хранится.
 */
const hashCache = new Map();

async function hashPassword(password, salt = 'byteforge-mock-salt') {
  const cacheKey = `${salt}:${password}`;
  if (hashCache.has(cacheKey)) return hashCache.get(cacheKey);
  const value = await computeHash(password, salt);
  hashCache.set(cacheKey, value);
  return value;
}

async function computeHash(password, salt) {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const enc = new TextEncoder();
    const key = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await subtle.deriveBits(
      { name: 'PBKDF2', salt: enc.encode(salt), iterations: 120000, hash: 'SHA-256' },
      key,
      256,
    );
    return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Node без WebCrypto в старых сборках: детерминированный fallback только для тестов.
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(`${salt}:${password}`).digest('hex');
}

/** Хранилище в памяти — для тестов и для окружений без localStorage. */
export function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
    get size() {
      return map.size;
    },
  };
}

/** Демо-посты, чтобы лента не была пустой при первом запуске. */
const SEED_POSTS = [
  {
    categoryId: 'general',
    author: 'Богдан',
    hoursAgo: 1,
    extraLike: true,
    title: 'Добро пожаловать на ByteForge',
    body: 'Это MVP форума: входим по никнейму, выбираем категорию и пишем посты. Пока данных немного — бэкенд в работе, поэтому всё хранится локально в браузере.',
    comments: ['Привет! Уже пробую писать посты.', 'Отлично, работает и с телефона.'],
  },
  {
    categoryId: 'tech',
    author: 'Богдан',
    hoursAgo: 6,
    title: 'Какую базу данных выбрать для форума',
    body: 'Смотрю в сторону PostgreSQL: нужны связи между пользователями, категориями и постами. У кого есть опыт с форумными нагрузками — подскажите, что взять?',
    comments: ['Для учебного объёма хватает и H2 в файловом режиме.'],
    commentAuthor: 'Артём',
    extraLike: true,
  },
  {
    categoryId: 'study',
    author: 'Артём',
    hoursAgo: 26,
    title: 'Разбили работу над проектом на спринты',
    body: 'Первый спринт — прототип и каркас интерфейса, второй — API и база, третий — тесты и полировка. Ставьте реакции, если формат удобный.',
    comments: ['Формат удобный, главное — не тащить задачи между спринтами.'],
    commentAuthor: 'Богдан',
  },
  {
    categoryId: 'offtop',
    author: 'Артём',
    hoursAgo: 50,
    title: 'Во что играете между дедлайнами',
    body: 'Нужен проект на пару вечеров, чтобы разгрузить голову. Лучше кооператив, но можно и одиночный.',
  },
];

/** Демо-сообщества. На бэкенде такого раздела пока нет (см. frontend/API.md). */
const SEED_COMMUNITIES = [
  { name: 'Java и JVM', description: 'Про Spring, Maven и всё, что крутится на виртуальной машине.', author: 'Богдан', hoursAgo: 30 },
  { name: 'Вёрстка', description: 'CSS, доступность, адаптив без фреймворков.', author: 'Артём', hoursAgo: 8 },
  { name: 'Учебные проекты', description: 'Помогаем друг другу с курсовыми и лабами.', author: 'Артём', hoursAgo: 54 },
];

/* ------------------------------------------------------------------ */
/* Мок-бэкенд на localStorage                                          */
/* ------------------------------------------------------------------ */

function createMockTransport({ storage, seed, delay }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function buildSeedDb() {
    const now = Date.now();
    const users = [];
    const posts = [];

    for (const item of SEED_POSTS) {
      let user = users.find((u) => u.username === item.author);
      if (!user) {
        user = { id: createId('user'), username: item.author, createdAt: new Date(now).toISOString() };
        users.push(user);
      }
      posts.push({
        id: createId('post'),
        title: item.title,
        body: item.body,
        categoryId: item.categoryId,
        authorId: user.id,
        author: user.username,
        createdAt: new Date(now - item.hoursAgo * 3600 * 1000).toISOString(),
      });
    }

    // У всех сид-пользователей демо-пароль SEED_PASSWORD (см. подсказку на экране входа).
    const seedHash = await hashPassword(SEED_PASSWORD);
    for (const user of users) user.passwordHash = seedHash;

    const comments = [];
    const likes = [];
    const communities = [];

    for (const item of SEED_POSTS) {
      const post = posts.find((candidate) => candidate.title === item.title);
      if (!post) continue;
      for (const text of item.comments ?? []) {
        const author = item.commentAuthor ?? 'Богдан';
        let user = users.find((u) => u.username === author);
        if (!user) {
          user = { id: createId('user'), username: author, createdAt: new Date(now).toISOString() };
          users.push(user);
        }
        comments.push({
          id: createId('comment'),
          postId: post.id,
          body: text,
          authorId: user.id,
          author: user.username,
          createdAt: new Date(now - (item.commentHoursAgo ?? 0.5) * 3600 * 1000).toISOString(),
        });
      }
      likes.push({ postId: post.id, userId: `seed_${post.id}`, username: 'Богдан' });
      if (item.extraLike) likes.push({ postId: post.id, userId: `seed2_${post.id}`, username: 'Гость' });
    }

    for (const item of SEED_COMMUNITIES) {
      const creator = users.find((u) => u.username === item.author);
      communities.push({
        id: createId('community'),
        name: item.name,
        description: item.description,
        creatorId: creator?.id ?? null,
        creator: item.author,
        createdAt: new Date(now - item.hoursAgo * 3600 * 1000).toISOString(),
      });
    }

    return {
      version: DB_VERSION,
      categories: DEFAULT_CATEGORIES.map((category) => ({ ...category })),
      users,
      posts,
      comments,
      likes,
      communities,
    };
  }

  function saveDb(db) {
    storage.setItem(DB_KEY, JSON.stringify(db));
  }

  async function loadDb() {
    const raw = storage.getItem(DB_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === DB_VERSION) {
          parsed.users ??= [];
          parsed.posts ??= [];
          parsed.categories ??= DEFAULT_CATEGORIES.map((category) => ({ ...category }));
          parsed.comments ??= [];
          parsed.likes ??= [];
          parsed.communities ??= [];
          return parsed;
        }
      } catch {
        /* повреждённые данные пересоздаём */
      }
    }
    const fresh = seed ? await buildSeedDb() : {
      version: DB_VERSION,
      categories: DEFAULT_CATEGORIES.map((category) => ({ ...category })),
      users: [],
      posts: [],
      comments: [],
      likes: [],
      communities: [],
    };
    saveDb(fresh);
    return fresh;
  }

  return {
    async register(username, password) {
      await sleep(delay);
      const db = await loadDb();
      const needle = username.toLowerCase();
      if (db.users.some((u) => u.username.toLowerCase() === needle)) {
        throw new ApiError('Такой никнейм уже занят', 409);
      }
      // Открытый пароль не сохраняется даже в демо: только PBKDF2-хеш.
      const user = {
        id: createId('user'),
        username,
        passwordHash: await hashPassword(password),
        createdAt: new Date().toISOString(),
      };
      db.users.push(user);
      saveDb(db);
      return { user: { id: user.id, username: user.username }, token: `mock.${user.id}` };
    },

    async login(username, password) {
      await sleep(delay);
      const db = await loadDb();
      const needle = username.toLowerCase();
      const user = db.users.find((u) => u.username.toLowerCase() === needle);

      // Бэкенд: нет пользователя или у него нет пароля → 401 «Неверный никнейм или пароль».
      if (!user || !user.passwordHash) throw new ApiError('Неверный никнейм или пароль', 401);

      const hash = await hashPassword(password);
      if (hash !== user.passwordHash) throw new ApiError('Неверный никнейм или пароль', 401);

      return {
        user: { id: user.id, username: user.username },
        token: `mock.${user.id}`,
      };
    },

    async listCategories() {
      await sleep(delay);
      const db = await loadDb();
      return db.categories.map((category) => ({
        ...category,
        postCount: db.posts.filter((post) => post.categoryId === category.id).length,
      }));
    },

    async listPosts({ categoryId = null } = {}, session = null) {
      await sleep(delay);
      const db = await loadDb();
      const posts = categoryId ? db.posts.filter((post) => post.categoryId === categoryId) : db.posts;
      return posts
        .slice()
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .map((post) => enrichPost(db, post, session));
    },

    async createPost({ title, body, categoryId, author }) {
      await sleep(delay);
      const db = await loadDb();
      const category = db.categories.find((c) => c.id === categoryId);
      if (!category) throw new ApiError('Такой категории не существует', 400);

      const post = {
        id: createId('post'),
        title,
        body,
        categoryId: category.id,
        categoryTitle: category.title,
        authorId: db.users.find((u) => u.username === author)?.id ?? null,
        author,
        createdAt: new Date().toISOString(),
      };

      db.posts.push(post);
      saveDb(db);
      return enrichPost(db, post, null);
    },

    async deletePost(postId, session) {
      await sleep(delay);
      const db = await loadDb();
      const index = db.posts.findIndex((post) => post.id === postId);
      if (index === -1) throw new ApiError('Пост не найден', 404);

      const post = db.posts[index];
      if (post.author.toLowerCase() !== session.user.username.toLowerCase()) {
        throw new ApiError('Можно удалять только свои посты', 403);
      }

      db.posts.splice(index, 1);
      for (const comment of db.comments.filter((item) => item.postId === postId)) {
        db.comments.splice(db.comments.indexOf(comment), 1);
      }
      for (const like of db.likes.filter((item) => item.postId === postId)) {
        db.likes.splice(db.likes.indexOf(like), 1);
      }
      saveDb(db);
      return { ok: true, id: postId };
    },

    /* ---------- комментарии ---------- */

    async listComments(postId) {
      await sleep(delay);
      const db = await loadDb();
      return db.comments
        .filter((comment) => comment.postId === postId)
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
        .map((comment) => ({ ...comment }));
    },

    async createComment({ postId, body }, session) {
      await sleep(delay);
      const db = await loadDb();
      const post = db.posts.find((item) => item.id === postId);
      if (!post) throw new ApiError('Пост не найден', 404);

      const author = db.users.find((u) => u.username === session.user.username);
      const comment = {
        id: createId('comment'),
        postId,
        body,
        authorId: author?.id ?? null,
        author: session.user.username,
        createdAt: new Date().toISOString(),
      };
      db.comments.push(comment);
      saveDb(db);
      return { ...comment };
    },

    async deleteComment(commentId, session) {
      await sleep(delay);
      const db = await loadDb();
      const index = db.comments.findIndex((comment) => comment.id === commentId);
      if (index === -1) throw new ApiError('Комментарий не найден', 404);
      if (db.comments[index].author.toLowerCase() !== session.user.username.toLowerCase()) {
        throw new ApiError('Можно удалять только свои комментарии', 403);
      }
      db.comments.splice(index, 1);
      saveDb(db);
      return { ok: true, id: commentId };
    },

    /* ---------- лайки ---------- */

    async toggleLike(postId, session) {
      await sleep(delay);
      const db = await loadDb();
      const post = db.posts.find((item) => item.id === postId);
      if (!post) throw new ApiError('Пост не найден', 404);

      const me = session.user.username;
      const existing = db.likes.find(
        (like) => like.postId === postId && like.username?.toLowerCase() === me.toLowerCase(),
      );

      if (existing) db.likes.splice(db.likes.indexOf(existing), 1);
      else db.likes.push({ postId, userId: session.user.id ?? null, username: me });

      saveDb(db);
      return {
        liked: !existing,
        likeCount: db.likes.filter((like) => like.postId === postId).length,
      };
    },

    /* ---------- сообщества ---------- */

    async listCommunities() {
      await sleep(delay);
      const db = await loadDb();
      return db.communities
        .slice()
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .map((community) => ({ ...community }));
    },

    async createCommunity({ name, description }, session) {
      await sleep(delay);
      const db = await loadDb();
      const exists = db.communities.some(
        (community) => community.name.toLowerCase() === name.toLowerCase(),
      );
      if (exists) throw new ApiError('Сообщество с таким названием уже существует', 409);

      const creator = db.users.find((u) => u.username === session.user.username);
      const community = {
        id: createId('community'),
        name,
        description,
        creatorId: creator?.id ?? null,
        creator: session.user.username,
        createdAt: new Date().toISOString(),
      };
      db.communities.push(community);
      saveDb(db);
      return { ...community };
    },
  };
}

/** Добавляет к посту счётчик комментариев и данные лайков. */
function enrichPost(db, post) {
  return {
    ...post,
    likeCount: db.likes.filter((like) => like.postId === post.id).length,
    commentCount: db.comments.filter((comment) => comment.postId === post.id).length,
  };
}

/* ------------------------------------------------------------------ */
/* REST-транспорт (реальный бэкенд)                                     */
/* ------------------------------------------------------------------ */

function createRestTransport({ baseUrl }) {
  async function request(path, { method = 'GET', body, session } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (session?.token) headers.Authorization = `Bearer ${session.token}`;

    let response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError('Сервер недоступен. Проверьте подключение к сети.', 0);
    }

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ApiError(payload?.message ?? `Ошибка сервера (${response.status})`, response.status);
    }
    return payload;
  }

  return {
    register: (username, password) =>
      request('/auth/register', { method: 'POST', body: { username, password } }),
    login: (username, password) =>
      request('/auth/login', { method: 'POST', body: { username, password } }),
    listCategories: () => request('/categories'),
    listPosts: ({ categoryId = null } = {}) =>
      request(categoryId ? `/posts?categoryId=${encodeURIComponent(categoryId)}` : '/posts'),
    createPost: ({ title, body, categoryId }, session) =>
      request('/posts', { method: 'POST', body: { title, body, categoryId }, session }),
    deletePost: (postId, session) =>
      request(`/posts/${encodeURIComponent(postId)}`, { method: 'DELETE', session }),

    /* Расширения: маршруты, которых ждём от бэкенда (описаны в frontend/API.md).
       Пока их нет, вызывать их можно только включив EXTENSIONS в config.js. */

    listComments: (postId) => request(`/posts/${encodeURIComponent(postId)}/comments`),
    createComment: ({ postId, body }, session) =>
      request(`/posts/${encodeURIComponent(postId)}/comments`, {
        method: 'POST',
        body: { body },
        session,
      }),
    deleteComment: (commentId, session) =>
      request(`/comments/${encodeURIComponent(commentId)}`, { method: 'DELETE', session }),
    toggleLike: (postId, session) =>
      request(`/posts/${encodeURIComponent(postId)}/like`, { method: 'POST', session }),
    listCommunities: () => request('/communities'),
    createCommunity: ({ name, description }, session) =>
      request('/communities', { method: 'POST', body: { name, description }, session }),
  };
}

/* ------------------------------------------------------------------ */
/* Публичная фабрика                                                   */
/* ------------------------------------------------------------------ */

/**
 * Создаёт клиент API.
 * @param {object} [options]
 * @param {'mock'|'rest'} [options.mode='mock'] режим работы
 * @param {string} [options.baseUrl=''] база REST API, например http://localhost:3000/api
 * @param {Storage} [options.storage] хранилище для мок-режима
 * @param {boolean} [options.seed=true] наполнять ли мок демо-постами
 * @param {number} [options.delay=180] искусственная задержка мок-ответа, мс
 */
export function createApi(options = {}) {
  const {
    mode = 'mock',
    baseUrl = '',
    storage = globalThis.localStorage,
    seed = true,
    delay = 180,
    extensions = mode === 'mock',
  } = options;

  if (mode === 'mock' && !storage) {
    throw new Error('Для режима mock нужно хранилище (localStorage)');
  }

  const transport =
    mode === 'rest'
      ? createRestTransport({ baseUrl })
      : createMockTransport({ storage, seed, delay });

  /** Возможности, которых нет на сервере, честно сообщают об этом. */
  const needsExtension = (what) => {
    if (extensions) return;
    throw unavailable(what);
  };

  return {
    mode,

    /** Доступны ли комментарии, лайки и сообщества в текущей конфигурации. */
    extensions,

    /** Регистрация: никнейм + пароль (пароль на сервер уходит, в localStorage не попадает). */
    async register({ username, password } = {}) {
      return transport.register(validateUsername(username), validatePassword(password));
    },

    /** Вход: никнейм + пароль. */
    async login({ username, password } = {}) {
      return transport.login(validateUsername(username), validatePassword(password));
    },

    async listCategories() {
      return transport.listCategories();
    },

    async listPosts(params = {}, session = null) {
      return transport.listPosts({ categoryId: params.categoryId ?? null }, session);
    },

    async createPost(input = {}, session) {
      const author = requireSession(session);
      return transport.createPost(
        {
          title: validateTitle(input.title),
          body: validateBody(input.body),
          categoryId: input.categoryId ?? null,
          author,
        },
        session,
      );
    },

    async deletePost(postId, session) {
      requireSession(session);
      if (!postId) throw new ApiError('Не указан пост', 400);
      return transport.deletePost(postId, session);
    },

    /* ---------- комментарии ---------- */

    async listComments(postId) {
      needsExtension('Комментарии');
      if (!postId) throw new ApiError('Не указан пост', 400);
      return transport.listComments(postId);
    },

    async createComment(input = {}, session) {
      needsExtension('Комментарии');
      requireSession(session);
      if (!input.postId) throw new ApiError('Не указан пост', 400);
      return transport.createComment(
        { postId: input.postId, body: validateComment(input.body) },
        session,
      );
    },

    async deleteComment(commentId, session) {
      needsExtension('Комментарии');
      requireSession(session);
      if (!commentId) throw new ApiError('Не указан комментарий', 400);
      return transport.deleteComment(commentId, session);
    },

    /* ---------- лайки ---------- */

    async toggleLike(postId, session) {
      needsExtension('Лайки');
      requireSession(session);
      if (!postId) throw new ApiError('Не указан пост', 400);
      return transport.toggleLike(postId, session);
    },

    /* ---------- сообщества ---------- */

    async listCommunities() {
      needsExtension('Сообщества');
      return transport.listCommunities();
    },

    async createCommunity(input = {}, session) {
      needsExtension('Сообщества');
      requireSession(session);
      return transport.createCommunity(
        {
          name: validateCommunityName(input.name),
          description: validateCommunityDescription(input.description),
        },
        session,
      );
    },
  };
}
