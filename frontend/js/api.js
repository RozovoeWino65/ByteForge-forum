/**
 * ByteForge — слой доступа к данным (API-клиент).
 *
 * Единственное место, где фронтенд «разговаривает с сервером». Поддерживаются
 * два режима с одинаковым публичным интерфейсом:
 *
 *   mode: 'mock' — данные в localStorage (демо без сервера, ?api=mock);
 *   mode: 'rest' — HTTP-запросы к REST API бэкенда (по умолчанию).
 *
 * Публичный интерфейс:
 *   login(), listCategories(), listPosts(), createPost(), deletePost(),
 *   votePost(), listComments(), createComment(), deleteComment(),
 *   listCommunities(), getCommunity(), createCommunity(), joinCommunity(),
 *   leaveCommunity(), getProfile()
 *
 * Модуль не зависит от DOM и от браузера: хранилище передаётся снаружи,
 * поэтому его можно тестировать в Node.js (см. tests/).
 */

const DB_KEY = 'byteforge:db';
/** 4 — у пользователей e-mail и хеш пароля (старая база пересоздаётся). */
const DB_VERSION = 4;

/** Ограничения полей — используются и в валидации, и в подсчёте символов в UI. */
export const LIMITS = {
  username: { min: 3, max: 20 },
  password: { min: 6, max: 128 },
  title: { min: 3, max: 140 },
  body: { min: 1, max: 3000 },
  comment: { min: 1, max: 2000 },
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

/** Никнейм: 3–20 символов, только латинские буквы, цифры и «_». */
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

export function validateUsername(value) {
  const name = String(value ?? '').trim();
  if (!name) throw new ApiError('Введите никнейм', 422);
  if (name.length < LIMITS.username.min || name.length > LIMITS.username.max) {
    throw new ApiError('Никнейм должен быть от ' + LIMITS.username.min + ' до ' + LIMITS.username.max + ' символов', 422);
  }
  if (!USERNAME_RE.test(name)) {
    throw new ApiError('В никнейме допустимы латинские буквы, цифры и «_»', 422);
  }
  return name;
}

/** E-mail: простая проверка формата; сервер дополнительно проверяет уникальность. */
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function validateEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (!email) throw new ApiError('Введите e-mail', 422);
  if (!EMAIL_RE.test(email)) throw new ApiError('Введите корректный e-mail', 422);
  return email;
}

export function validatePassword(value) {
  const password = String(value ?? '');
  if (!password) throw new ApiError('Введите пароль', 422);
  if (password.length < LIMITS.password.min || password.length > LIMITS.password.max) {
    throw new ApiError('Пароль должен содержать от ' + LIMITS.password.min + ' до ' + LIMITS.password.max + ' символов', 422);
  }
  return password;
}

export function validatePasswordConfirm(password, confirm) {
  const again = String(confirm ?? '');
  if (!again) throw new ApiError('Повторите пароль', 422);
  if (again !== password) throw new ApiError('Пароли не совпадают', 422);
  return again;
}

export function validateTitle(value) {
  const title = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!title) throw new ApiError('Введите заголовок поста', 422);
  if (title.length < LIMITS.title.min) throw new ApiError('Заголовок короче ' + LIMITS.title.min + ' символов', 422);
  if (title.length > LIMITS.title.max) throw new ApiError('Заголовок длиннее ' + LIMITS.title.max + ' символов', 422);
  return title;
}

export function validateBody(value) {
  const body = String(value ?? '').trim();
  if (body.length < LIMITS.body.min) throw new ApiError('Напишите текст поста', 422);
  if (body.length > LIMITS.body.max) throw new ApiError('Текст поста длиннее ' + LIMITS.body.max + ' символов', 422);
  return body;
}

export function validateComment(value) {
  const text = String(value ?? '').trim();
  if (!text) throw new ApiError('Напишите комментарий', 422);
  if (text.length > LIMITS.comment.max) throw new ApiError('Длина комментария — от 1 до ' + LIMITS.comment.max + ' символов', 422);
  return text;
}

export function validateCommunityName(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new ApiError('Введите название сообщества', 422);
  if (name.length < LIMITS.community.nameMin || name.length > LIMITS.community.nameMax) {
    throw new ApiError('Название сообщества: от ' + LIMITS.community.nameMin + ' до ' + LIMITS.community.nameMax + ' символов', 422);
  }
  return name;
}

export function validateCommunityDescription(value) {
  const description = String(value ?? '').trim();
  if (!description) throw new ApiError('Введите описание сообщества', 422);
  if (description.length > LIMITS.community.descriptionMax) {
    throw new ApiError('Описание длиннее ' + LIMITS.community.descriptionMax + ' символов', 422);
  }
  return description;
}

function requireSession(session) {
  const username = session?.user?.username;
  if (!username) throw new ApiError('Нужно войти в аккаунт', 401);
  return username;
}

/* ------------------------------------------------------------------ */
/* Утилиты                                                             */
/* ------------------------------------------------------------------ */

let idCounter = 0;
function createId(prefix) {
  idCounter += 1;
  const random =
    globalThis.crypto?.randomUUID?.() ??
    (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  return (prefix || 'id') + '_' + random + idCounter;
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

/** Демо-посты, чтобы лента не была пустой при первом запуске (mock). */
const SEED_POSTS = [
  {
    categoryId: 'general',
    author: 'Bogdan',
    hoursAgo: 1,
    up: 3,
    down: 0,
    community: null,
    title: 'Добро пожаловать на ByteForge',
    body: 'Это MVP форума: входим по никнейму, выбираем категорию, голосуем и пишем посты. Все данные — в браузере, бэкенд можно посмотреть отдельно.',
    comments: ['Привет! Уже пробую писать посты.', 'Отлично, работает и с телефона.'],
  },
  {
    categoryId: 'tech',
    author: 'Bogdan',
    hoursAgo: 6,
    up: 5,
    down: 1,
    community: 'Java и JVM',
    title: 'Какую базу данных выбрать для форума',
    body: 'Смотрю в сторону PostgreSQL: нужны связи между пользователями, категориями и постами. У кого есть опыт с форумными нагрузками — подскажите, что взять?',
    comments: ['Для учебного объёма хватает и H2 в файловом режиме.'],
    commentAuthor: 'Artem',
  },
  {
    categoryId: 'study',
    author: 'Artem',
    hoursAgo: 26,
    up: 2,
    down: 0,
    community: null,
    title: 'Разбили работу над проектом на спринты',
    body: 'Первый спринт — прототип и каркас интерфейса, второй — API и база, третий — тесты и полировка. Ставьте реакции, если формат удобный.',
    comments: ['Формат удобный, главное — не тащить задачи между спринтами.'],
    commentAuthor: 'Bogdan',
  },
  {
    categoryId: 'offtop',
    author: 'Artem',
    hoursAgo: 50,
    up: 0,
    down: 0,
    community: null,
    title: 'Во что играете между дедлайнами',
    body: 'Нужен проект на пару вечеров, чтобы разгрузить голову. Лучше кооператив, но можно и одиночный.',
  },
];

/** Демо-сообщества. */
const SEED_COMMUNITIES = [
  { name: 'Java и JVM', description: 'Про Spring, Maven и всё, что крутится на виртуальной машине.', author: 'Bogdan', hoursAgo: 30 },
  { name: 'Вёрстка', description: 'CSS, доступность, адаптив без фреймворков.', author: 'Artem', hoursAgo: 8 },
  { name: 'Учебные проекты', description: 'Помогаем друг другу с курсовыми и лабами.', author: 'Artem', hoursAgo: 54 },
];

/* ------------------------------------------------------------------ */
/* Мок-бэкенд на localStorage                                          */
/* ------------------------------------------------------------------ */

/** PBKDF2-SHA256 для мок-режима (пароль в localStorage хранится только хешем). */
async function mockHashPassword(password) {
  const salt = 'byteforge-mock';
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const enc = new TextEncoder();
    const key = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await subtle.deriveBits(
      { name: 'PBKDF2', salt: enc.encode(salt), iterations: 120000, hash: 'SHA-256' },
      key,
      256,
    );
    return [...new Uint8Array(bits)].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(salt + ':' + password).digest('hex');
}

/** Публичное представление пользователя: без хеша пароля (как на бэкенде). */
function publicUser(user) {
  const { passwordHash, ...rest } = user;
  return rest;
}

function createMockTransport({ storage, seed, delay }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function buildSeedDb() {
    const now = Date.now();
    const users = [];
    const posts = [];
    const comments = [];
    const votes = [];
    const communities = [];
    const members = [];

    const ensureUser = (name) => {
      let user = users.find((u) => u.username.toLowerCase() === name.toLowerCase());
      if (!user) {
        user = { id: createId('user'), username: name, bio: '', createdAt: new Date(now).toISOString() };
        users.push(user);
      }
      return user;
    };

    for (const item of SEED_COMMUNITIES) {
      const creator = ensureUser(item.author);
      const community = {
        id: createId('community'),
        name: item.name,
        description: item.description,
        creatorId: creator.id,
        creator: item.author,
        createdAt: new Date(now - item.hoursAgo * 3600 * 1000).toISOString(),
      };
      communities.push(community);
      members.push({ communityId: community.id, userId: creator.id });
    }

    for (const item of SEED_POSTS) {
      const user = ensureUser(item.author);
      const community = item.community ? communities.find((c) => c.name === item.community) : null;
      const post = {
        id: createId('post'),
        title: item.title,
        body: item.body,
        categoryId: item.categoryId,
        communityId: community ? community.id : null,
        authorId: user.id,
        author: user.username,
        createdAt: new Date(now - item.hoursAgo * 3600 * 1000).toISOString(),
      };
      posts.push(post);
      for (let i = 0; i < (item.up ?? 0); i += 1) votes.push({ postId: post.id, userId: 'seed_up_' + i + '_' + post.id, value: 1 });
      for (let i = 0; i < (item.down ?? 0); i += 1) votes.push({ postId: post.id, userId: 'seed_down_' + i + '_' + post.id, value: -1 });
      for (const text of item.comments ?? []) {
        const author = ensureUser(item.commentAuthor ?? 'Bogdan');
        comments.push({
          id: createId('comment'),
          postId: post.id,
          body: text,
          authorId: author.id,
          author: author.username,
          createdAt: new Date(now - 1800 * 1000).toISOString(),
        });
      }
    }

    return {
      version: DB_VERSION,
      categories: DEFAULT_CATEGORIES.map((category) => ({ ...category })),
      users,
      posts,
      comments,
      votes,
      communities,
      members,
    };
  }

  function saveDb(db) {
    storage.setItem(DB_KEY, JSON.stringify(db));
  }

  function loadDb() {
    const raw = storage.getItem(DB_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === DB_VERSION) {
          parsed.users ??= [];
          parsed.posts ??= [];
          parsed.categories ??= DEFAULT_CATEGORIES.map((category) => ({ ...category }));
          parsed.comments ??= [];
          parsed.votes ??= [];
          parsed.communities ??= [];
          parsed.members ??= [];
          return parsed;
        }
      } catch {
        /* повреждённые данные пересоздаём */
      }
    }
    const fresh = seed
      ? buildSeedDb()
      : {
          version: DB_VERSION,
          categories: DEFAULT_CATEGORIES.map((category) => ({ ...category })),
          users: [],
          posts: [],
          comments: [],
          votes: [],
          communities: [],
          members: [],
        };
    saveDb(fresh);
    return fresh;
  }

  function scoreOf(db, postId) {
    let up = 0;
    let down = 0;
    for (const vote of db.votes) {
      if (vote.postId !== postId) continue;
      if (vote.value === 1) up += 1;
      else if (vote.value === -1) down += 1;
    }
    return { score: up - down, upvotes: up, downvotes: down };
  }

  function myVoteOf(db, postId, session) {
    const id = session?.user?.id;
    if (!id) return 0;
    const vote = db.votes.find((item) => item.postId === postId && item.userId === id);
    return vote ? vote.value : 0;
  }

  function enrichPost(db, post, session) {
    const counts = scoreOf(db, post.id);
    const community = post.communityId ? db.communities.find((c) => c.id === post.communityId) : null;
    return {
      ...post,
      communityName: community ? community.name : null,
      score: counts.score,
      upvotes: counts.upvotes,
      downvotes: counts.downvotes,
      myVote: myVoteOf(db, post.id, session),
      commentCount: db.comments.filter((comment) => comment.postId === post.id).length,
    };
  }

  function communityView(db, community, session) {
    const membership = db.members.filter((m) => m.communityId === community.id);
    return {
      ...community,
      memberCount: membership.length,
      postCount: db.posts.filter((post) => post.communityId === community.id).length,
      isMember: Boolean(session?.user?.id) && membership.some((m) => m.userId === session.user.id),
    };
  }

  return {
    async register({ username, email, password }) {
      await sleep(delay);
      const db = loadDb();
      const mail = String(email).toLowerCase();
      const existing = db.users.find((u) => u.username.toLowerCase() === username.toLowerCase());
      if (existing && !(existing.email == null && existing.passwordHash == null)) {
        throw new ApiError('Такой никнейм уже занят', 409);
      }
      if (db.users.some((u) => (u.email || '').toLowerCase() === mail && u !== existing)) {
        throw new ApiError('Эта почта уже используется', 409);
      }
      const hash = await mockHashPassword(password);
      let user = existing;
      if (user) {
        user.email = mail; user.passwordHash = hash;
      } else {
        user = { id: createId('user'), username, email: mail, passwordHash: hash, bio: '', createdAt: new Date().toISOString() };
        db.users.push(user);
      }
      saveDb(db);
      return { user: publicUser(user), token: 'mock.' + user.id };
    },

    async login({ email, password }) {
      await sleep(delay);
      const db = loadDb();
      const mail = String(email).toLowerCase();
      const user = db.users.find((u) => (u.email || '').toLowerCase() === mail && u.passwordHash);
      if (!user) throw new ApiError('Неверный e-mail или пароль', 401);
      const hash = await mockHashPassword(password);
      if (hash !== user.passwordHash) throw new ApiError('Неверный e-mail или пароль', 401);
      return { user: publicUser(user), token: 'mock.' + user.id };
    },

    async listCategories() {
      await sleep(delay);
      const db = loadDb();
      return db.categories.map((category) => ({
        ...category,
        postCount: db.posts.filter((post) => post.categoryId === category.id).length,
      }));
    },

    async listPosts({ categoryId = null, communityId = null, sort = 'new' } = {}, session = null) {
      await sleep(delay);
      const db = loadDb();
      let posts = db.posts;
      if (categoryId) posts = posts.filter((post) => post.categoryId === categoryId);
      if (communityId) posts = posts.filter((post) => post.communityId === communityId);
      const enriched = posts.slice().map((post) => enrichPost(db, post, session));
      enriched.sort((a, b) => {
        if (sort === 'top' && b.score !== a.score) return b.score - a.score;
        return new Date(b.createdAt) - new Date(a.createdAt);
      });
      return enriched;
    },

    async createPost({ title, body, categoryId, communityId = null }, session) {
      await sleep(delay);
      const db = loadDb();
      const category = db.categories.find((c) => c.id === categoryId);
      if (!category) throw new ApiError('Такой категории не существует', 422);
      if (communityId && !db.communities.some((c) => c.id === communityId)) {
        throw new ApiError('Такого сообщества не существует', 422);
      }
      const user = db.users.find((u) => u.id === session?.user?.id) ?? db.users.find((u) => u.username === session?.user?.username);
      const post = {
        id: createId('post'),
        title,
        body,
        categoryId: category.id,
        communityId: communityId || null,
        authorId: user?.id ?? null,
        author: session.user.username,
        createdAt: new Date().toISOString(),
      };
      db.posts.push(post);
      saveDb(db);
      return enrichPost(db, post, session);
    },

    async deletePost(postId, session) {
      await sleep(delay);
      const db = loadDb();
      const index = db.posts.findIndex((post) => post.id === postId);
      if (index === -1) throw new ApiError('Пост не найден', 404);
      const post = db.posts[index];
      if (String(post.authorId) !== String(session?.user?.id)) {
        throw new ApiError('Можно удалять только свои посты', 403);
      }
      db.posts.splice(index, 1);
      db.comments = db.comments.filter((item) => item.postId !== postId);
      db.votes = db.votes.filter((item) => item.postId !== postId);
      saveDb(db);
      return { ok: true, id: postId };
    },

    async votePost(postId, value, session) {
      await sleep(delay);
      const db = loadDb();
      const post = db.posts.find((item) => item.id === postId);
      if (!post) throw new ApiError('Пост не найден', 404);
      if (![1, -1, 0].includes(value)) throw new ApiError('Недопустимое значение голоса', 422);
      const userId = session.user.id;
      const index = db.votes.findIndex((v) => v.postId === postId && v.userId === userId);
      const existing = index === -1 ? null : db.votes[index];
      if (value === 0 || (existing && existing.value === value)) {
        if (index !== -1) db.votes.splice(index, 1);
      } else if (existing) {
        existing.value = value;
      } else {
        db.votes.push({ postId, userId, value });
      }
      saveDb(db);
      return { ...scoreOf(db, postId), myVote: myVoteOf(db, postId, session) };
    },

    async listComments(postId) {
      await sleep(delay);
      const db = loadDb();
      if (!db.posts.some((post) => post.id === postId)) throw new ApiError('Пост не найден', 404);
      return db.comments
        .filter((comment) => comment.postId === postId)
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
        .map((comment) => ({ ...comment }));
    },

    async createComment({ postId, body }, session) {
      await sleep(delay);
      const db = loadDb();
      const post = db.posts.find((item) => item.id === postId);
      if (!post) throw new ApiError('Пост не найден', 404);
      const author = db.users.find((u) => u.id === session?.user?.id) ?? db.users.find((u) => u.username === session?.user?.username);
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
      const db = loadDb();
      const index = db.comments.findIndex((comment) => comment.id === commentId);
      if (index === -1) throw new ApiError('Комментарий не найден', 404);
      if (String(db.comments[index].authorId) !== String(session?.user?.id)) {
        throw new ApiError('Можно удалять только свои комментарии', 403);
      }
      db.comments.splice(index, 1);
      saveDb(db);
      return { ok: true, id: commentId };
    },

    async listCommunities(session = null) {
      await sleep(delay);
      const db = loadDb();
      return db.communities
        .slice()
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .map((community) => communityView(db, community, session));
    },

    async getCommunity(id, session = null) {
      await sleep(delay);
      const db = loadDb();
      const community = db.communities.find((c) => c.id === id);
      if (!community) throw new ApiError('Сообщество не найдено', 404);
      return communityView(db, community, session);
    },

    async createCommunity({ name, description }, session) {
      await sleep(delay);
      const db = loadDb();
      if (db.communities.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
        throw new ApiError('Сообщество с таким названием уже существует', 409);
      }
      const user = db.users.find((u) => u.id === session?.user?.id);
      const community = {
        id: createId('community'),
        name,
        description,
        creatorId: user?.id ?? null,
        creator: session.user.username,
        createdAt: new Date().toISOString(),
      };
      db.communities.push(community);
      if (user) db.members.push({ communityId: community.id, userId: user.id });
      saveDb(db);
      return communityView(db, community, session);
    },

    async joinCommunity(id, session) {
      await sleep(delay);
      const db = loadDb();
      const community = db.communities.find((c) => c.id === id);
      if (!community) throw new ApiError('Сообщество не найдено', 404);
      const userId = session.user.id;
      if (!db.members.some((m) => m.communityId === id && m.userId === userId)) {
        db.members.push({ communityId: id, userId });
        saveDb(db);
      }
      return communityView(db, community, session);
    },

    async leaveCommunity(id, session) {
      await sleep(delay);
      const db = loadDb();
      const community = db.communities.find((c) => c.id === id);
      if (!community) throw new ApiError('Сообщество не найдено', 404);
      db.members = db.members.filter((m) => !(m.communityId === id && m.userId === session.user.id));
      saveDb(db);
      return communityView(db, community, session);
    },

    async getProfile(session) {
      await sleep(delay);
      const db = loadDb();
      const userId = session.user.id;
      const user = db.users.find((u) => u.id === userId);
      const mine = db.posts
        .filter((post) => post.authorId === userId)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .map((post) => enrichPost(db, post, session));
      return {
        user: user ? publicUser(user) : { id: userId, username: session.user.username, email: '', bio: '', createdAt: null },
        postCount: mine.length,
        commentCount: db.comments.filter((comment) => comment.authorId === userId).length,
        posts: mine,
      };
    },
  };
}

/* ------------------------------------------------------------------ */
/* REST-транспорт (реальный бэкенд)                                    */
/* ------------------------------------------------------------------ */

function createRestTransport({ baseUrl }) {
  async function request(path, { method = 'GET', body, session } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (session?.token) headers.Authorization = 'Bearer ' + session.token;

    let response;
    try {
      response = await fetch(baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError('Сервер недоступен. Проверьте подключение к сети.', 0);
    }

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ApiError(payload?.message ?? 'Ошибка сервера (' + response.status + ')', response.status);
    }
    return payload;
  }

  const qs = (params) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== null && value !== undefined && value !== '') search.set(key, value);
    }
    const text = search.toString();
    return text ? '?' + text : '';
  };

  return {
    register: ({ username, email, password, confirm }) =>
      request('/auth/register', { method: 'POST', body: { username, email, password, confirm } }),
    login: ({ email, password }) => request('/auth/login', { method: 'POST', body: { email, password } }),
    listCategories: () => request('/categories'),
    listPosts: ({ categoryId = null, communityId = null, sort = 'new' } = {}, session = null) =>
      request('/posts' + qs({ categoryId, communityId, sort }), { session }),
    createPost: ({ title, body, categoryId, communityId }, session) =>
      request('/posts', { method: 'POST', body: { title, body, categoryId, communityId: communityId || null }, session }),
    deletePost: (postId, session) => request('/posts/' + encodeURIComponent(postId), { method: 'DELETE', session }),
    votePost: (postId, value, session) =>
      request('/posts/' + encodeURIComponent(postId) + '/vote', { method: 'POST', body: { value }, session }),
    listComments: (postId) => request('/posts/' + encodeURIComponent(postId) + '/comments'),
    createComment: ({ postId, body }, session) =>
      request('/posts/' + encodeURIComponent(postId) + '/comments', { method: 'POST', body: { body }, session }),
    deleteComment: (commentId, session) => request('/comments/' + encodeURIComponent(commentId), { method: 'DELETE', session }),
    listCommunities: (session = null) => request('/communities', { session }),
    getCommunity: (id, session = null) => request('/communities/' + encodeURIComponent(id), { session }),
    createCommunity: ({ name, description }, session) =>
      request('/communities', { method: 'POST', body: { name, description }, session }),
    joinCommunity: (id, session) => request('/communities/' + encodeURIComponent(id) + '/join', { method: 'POST', session }),
    leaveCommunity: (id, session) => request('/communities/' + encodeURIComponent(id) + '/leave', { method: 'POST', session }),
    getProfile: (session) => request('/profile', { session }),
  };
}

/* ------------------------------------------------------------------ */
/* Публичная фабрика                                                   */
/* ------------------------------------------------------------------ */

/**
 * Создаёт клиент API.
 * @param {object} [options]
 * @param {'mock'|'rest'} [options.mode='rest'] режим работы
 * @param {string} [options.baseUrl=''] база REST API, например http://localhost:3000/api
 * @param {Storage} [options.storage] хранилище для мок-режима
 * @param {boolean} [options.seed=true] наполнять ли мок демо-постами
 * @param {number} [options.delay=180] искусственная задержка мок-ответа, мс
 */
export function createApi(options = {}) {
  const {
    mode = 'rest',
    baseUrl = '',
    storage = globalThis.localStorage,
    seed = true,
    delay = 180,
    extensions = true,
  } = options;

  if (mode === 'mock' && !storage) {
    throw new Error('Для режима mock нужно хранилище (localStorage)');
  }

  const transport =
    mode === 'rest' ? createRestTransport({ baseUrl }) : createMockTransport({ storage, seed, delay });

  return {
    mode,
    extensions,

    /** Регистрация: никнейм + e-mail + пароль (пароль уходит на сервер и хранится хешем). */
    async register(input = {}) {
      const username = validateUsername(input.username);
      const email = validateEmail(input.email);
      const password = validatePassword(input.password);
      const confirm = validatePasswordConfirm(password, input.confirm);
      return transport.register({ username, email, password, confirm });
    },

    /** Вход по e-mail + паролю. */
    async login(input = {}) {
      const email = validateEmail(input.email);
      const password = String(input.password ?? '');
      if (!password) throw new ApiError('Введите пароль', 422);
      return transport.login({ email, password });
    },

    async listCategories() {
      return transport.listCategories();
    },

    async listPosts(params = {}, session = null) {
      return transport.listPosts(
        {
          categoryId: params.categoryId ?? null,
          communityId: params.communityId ?? null,
          sort: params.sort === 'top' ? 'top' : 'new',
        },
        session,
      );
    },

    async createPost(input = {}, session) {
      requireSession(session);
      return transport.createPost(
        {
          title: validateTitle(input.title),
          body: validateBody(input.body),
          categoryId: input.categoryId ?? null,
          communityId: input.communityId ?? null,
        },
        session,
      );
    },

    async deletePost(postId, session) {
      requireSession(session);
      if (!postId) throw new ApiError('Не указан пост', 400);
      return transport.deletePost(postId, session);
    },

    async votePost(postId, value, session) {
      requireSession(session);
      if (!postId) throw new ApiError('Не указан пост', 400);
      const normalized = value === 1 || value === -1 ? value : 0;
      return transport.votePost(postId, normalized, session);
    },

    async listComments(postId) {
      if (!postId) throw new ApiError('Не указан пост', 400);
      return transport.listComments(postId);
    },

    async createComment(input = {}, session) {
      requireSession(session);
      if (!input.postId) throw new ApiError('Не указан пост', 400);
      return transport.createComment({ postId: input.postId, body: validateComment(input.body) }, session);
    },

    async deleteComment(commentId, session) {
      requireSession(session);
      if (!commentId) throw new ApiError('Не указан комментарий', 400);
      return transport.deleteComment(commentId, session);
    },

    async listCommunities(session = null) {
      return transport.listCommunities(session);
    },

    async getCommunity(id, session = null) {
      if (!id) throw new ApiError('Не указано сообщество', 400);
      return transport.getCommunity(id, session);
    },

    async createCommunity(input = {}, session) {
      requireSession(session);
      return transport.createCommunity(
        { name: validateCommunityName(input.name), description: validateCommunityDescription(input.description) },
        session,
      );
    },

    async joinCommunity(id, session) {
      requireSession(session);
      return transport.joinCommunity(id, session);
    },

    async leaveCommunity(id, session) {
      requireSession(session);
      return transport.leaveCommunity(id, session);
    },

    async getProfile(session) {
      requireSession(session);
      return transport.getProfile(session);
    },
  };
}
