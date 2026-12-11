/**
 * Тесты уровня данных (без браузера): Node.js test runner.
 * Запуск: npm test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createApi, createMemoryStorage, validateUsername, validateTitle, ApiError, LIMITS } from '../js/api.js';

function makeApi(options = {}) {
  return createApi({ mode: 'mock', storage: createMemoryStorage(), delay: 0, seed: false, ...options });
}

const session = (username) => ({ user: { id: 'u1', username }, token: 't' });

/** Демо-пароль пользователей из сида (mock). */
const PASSWORD = 'demo-12345';

/** Вход в тестах; у нового пользователя предварительно создаётся аккаунт. */
async function login(api, username, password = PASSWORD) {
  try {
    return await api.login({ username, password });
  } catch (error) {
    if (error.status !== 401) throw error;
    await api.register({ username, password });
    return api.login({ username, password });
  }
}

test('вход создаёт пользователя и возвращает сессию', async () => {
  const api = makeApi();
  const result = await login(api, '  Артём  ');
  assert.equal(result.user.username, 'Артём');
  assert.ok(result.token);
});

test('повторный вход под тем же ником не дублирует пользователя', async () => {
  const storage = createMemoryStorage();
  const api = makeApi({ storage });
  const first = await login(api, 'Artem');
  const second = await login(api, 'artem');
  assert.equal(first.user.id, second.user.id);
});

test('никнейм валидируется: пустой и слишком короткий', async () => {
  const api = makeApi();
  await assert.rejects(() => login(api, '   '), /Введите никнейм/);
  await assert.rejects(() => login(api, 'A'), /короче/);
});

test('никнейм с пробелом внутри отклоняется', async () => {
  assert.throws(() => validateUsername('Art em'), ApiError);
  assert.equal(validateUsername('art_em-1'), 'art_em-1');
});

test('категории возвращаются со счётчиком постов', async () => {
  const api = makeApi();
  const categories = await api.listCategories();
  assert.ok(categories.length >= 3);
  for (const category of categories) {
    assert.equal(typeof category.postCount, 'number');
  }
});

test('создание поста добавляет его в ленту первым', async () => {
  const api = makeApi();
  const created = await api.createPost(
    { title: 'Первый пост', body: 'Текст поста', categoryId: 'general' },
    session('Artem'),
  );
  assert.equal(created.author, 'Artem');

  const posts = await api.listPosts();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].id, created.id);
});

test('пост без текста или с коротким заголовком не создаётся', async () => {
  const api = makeApi();
  const me = session('Artem');
  await assert.rejects(() => api.createPost({ title: 'Ок', body: 'текст', categoryId: 'general' }, me), /Заголовок короче/);
  await assert.rejects(() => api.createPost({ title: 'Норм заголовок', body: '   ', categoryId: 'general' }, me), /Напишите текст/);
});

test('слишком длинный заголовок отклоняется', async () => {
  const api = makeApi();
  const title = 'a'.repeat(LIMITS.title.max + 1);
  await assert.rejects(() => api.createPost({ title, body: 'текст', categoryId: 'general' }, session('Artem')), /длиннее/);
});

test('создание поста без сессии — ошибка 401', async () => {
  const api = makeApi();
  await assert.rejects(
    () => api.createPost({ title: 'Заголовок', body: 'текст', categoryId: 'general' }, null),
    (error) => error.status === 401,
  );
});

test('несуществующая категория отклоняется', async () => {
  const api = makeApi();
  await assert.rejects(
    () => api.createPost({ title: 'Заголовок', body: 'текст', categoryId: 'nope' }, session('Artem')),
    /не существует/,
  );
});

test('фильтрация постов по категории', async () => {
  const api = makeApi();
  const me = session('Artem');
  await api.createPost({ title: 'Про код', body: 'текст', categoryId: 'tech' }, me);
  await api.createPost({ title: 'Про игры', body: 'текст', categoryId: 'games' }, me);

  const tech = await api.listPosts({ categoryId: 'tech' });
  assert.equal(tech.length, 1);
  assert.equal(tech[0].categoryId, 'tech');
});

test('удалить можно только свой пост', async () => {
  const api = makeApi();
  const post = await api.createPost(
    { title: 'Заголовок', body: 'текст', categoryId: 'general' },
    session('Artem'),
  );

  await assert.rejects(() => api.deletePost(post.id, session('Богдан')), (error) => error.status === 403);
  const result = await api.deletePost(post.id, session('Artem'));
  assert.equal(result.ok, true);
  assert.equal((await api.listPosts()).length, 0);
});

test('демо-данные наполняют пустую базу', async () => {
  const api = makeApi({ seed: true });
  const posts = await api.listPosts();
  assert.ok(posts.length >= 4);
  // лента отсортирована от новых к старым
  const dates = posts.map((post) => new Date(post.createdAt).getTime());
  assert.deepEqual(dates, [...dates].sort((a, b) => b - a));
});

test('данные сохраняются между экземплярами API (одно хранилище)', async () => {
  const storage = createMemoryStorage();
  const a = makeApi({ storage });
  await a.createPost({ title: 'Сохраняемый', body: 'текст', categoryId: 'general' }, session('Artem'));

  const b = makeApi({ storage });
  const posts = await b.listPosts();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].title, 'Сохраняемый');
});

/* ------------------------------------------------------------------ */
/* Расширения: комментарии, лайки, сообщества                          */
/* ------------------------------------------------------------------ */

test('посты приходят с количеством лайков и комментариев', async () => {
  const api = makeApi({ seed: true });
  const me = await login(api, 'Артём');
  const posts = await api.listPosts({}, me);
  for (const post of posts) {
    assert.equal(typeof post.likeCount, 'number');
    assert.equal(typeof post.commentCount, 'number');
  }
});

test('лайк ставится и снимается, счётчик идёт за сервером', async () => {
  const api = makeApi();
  const me = await login(api, 'Артём');
  const post = await api.createPost(
    { title: 'Пост для лайка', body: 'текст', categoryId: 'general' },
    me,
  );

  const liked = await api.toggleLike(post.id, me);
  assert.equal(liked.liked, true);
  assert.equal(liked.likeCount, 1);

  const unliked = await api.toggleLike(post.id, me);
  assert.equal(unliked.liked, false);
  assert.equal(unliked.likeCount, 0);
});

test('лайк без сессии — 401', async () => {
  const api = makeApi();
  await assert.rejects(() => api.toggleLike('p_1', null), (error) => error.status === 401);
});

test('комментарии: создание, список, удаление только своего', async () => {
  const api = makeApi();
  const me = await login(api, 'Артём');
  const post = await api.createPost(
    { title: 'Пост с комментариями', body: 'текст', categoryId: 'general' },
    me,
  );

  const comment = await api.createComment({ postId: post.id, body: 'Первый!' }, me);
  assert.equal(comment.author, 'Артём');

  const list = await api.listComments(post.id);
  assert.equal(list.length, 1);

  await assert.rejects(
    () => api.deleteComment(comment.id, session('Богдан')),
    (error) => error.status === 403,
  );
  await api.deleteComment(comment.id, me);
  assert.equal((await api.listComments(post.id)).length, 0);
});

test('пустой комментарий отклоняется, пост без комментариев — пустой список', async () => {
  const api = makeApi();
  const me = await login(api, 'Артём');
  const post = await api.createPost(
    { title: 'Заголовок поста', body: 'текст', categoryId: 'general' },
    me,
  );

  assert.deepEqual(await api.listComments(post.id), []);
  await assert.rejects(
    () => api.createComment({ postId: post.id, body: '   ' }, me),
    /Напишите комментарий/,
  );
});

test('удаление поста убирает его комментарии и лайки', async () => {
  const api = makeApi();
  const me = await login(api, 'Артём');
  const post = await api.createPost(
    { title: 'Временный пост', body: 'текст', categoryId: 'general' },
    me,
  );
  await api.createComment({ postId: post.id, body: 'текст комментария' }, me);
  await api.toggleLike(post.id, me);
  await api.deletePost(post.id, me);

  assert.equal((await api.listComments(post.id)).length, 0);
});

test('сообщества: создание, список, запрет дублей', async () => {
  const api = makeApi();
  const me = await login(api, 'Артём');

  const created = await api.createCommunity({ name: 'Тестовое', description: 'описание' }, me);
  assert.equal(created.name, 'Тестовое');
  assert.equal(created.creator, 'Артём');

  const list = await api.listCommunities();
  assert.equal(list.length, 1);

  await assert.rejects(
    () => api.createCommunity({ name: 'тестовое' }, me),
    (error) => error.status === 409,
  );
});

test('название сообщества валидируется', async () => {
  const api = makeApi();
  const me = await login(api, 'Артём');
  await assert.rejects(() => api.createCommunity({ name: '  ' }, me), /название/i);
  await assert.rejects(
    () => api.createCommunity({ name: 'a'.repeat(61) }, me),
    /от 2 до 60/,
  );
});

test('в режиме rest расширения выключены и честно сообщают об этом', async () => {
  const api = createApi({ mode: 'rest', baseUrl: 'http://127.0.0.1:1/api' });
  assert.equal(api.extensions, false);
  await assert.rejects(() => api.listComments('p_1'), (error) => error.status === 501);
  await assert.rejects(() => api.listCommunities(), (error) => error.status === 501);
  await assert.rejects(() => api.toggleLike('p_1', session('Артём')), (error) => error.status === 501);
});

test('расширения можно включить флагом для будущего бэкенда', async () => {
  const api = createApi({ mode: 'rest', baseUrl: 'http://127.0.0.1:1/api', extensions: true });
  assert.equal(api.extensions, true);
  // сервера нет — доходит до сети и падает с понятной ошибкой, а не 501
  await assert.rejects(() => api.listCommunities(), (error) => error.status === 0);
});
