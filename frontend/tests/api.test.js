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

const EMAIL_OF = (username) => username.trim().toLowerCase() + '@example.com';
const PASSWORD = 'secret123';

/** Регистрирует (если ещё нет) и входит; возвращает сессию. */
async function login(api, username) {
  const name = username.trim();
  const email = EMAIL_OF(name);
  try {
    await api.register({ username: name, email, password: PASSWORD, confirm: PASSWORD });
  } catch (error) {
    if (error.status !== 409) throw error;
  }
  return api.login({ email, password: PASSWORD });
}

test('регистрация создаёт пользователя и сессию (нормализация e-mail)', async () => {
  const api = makeApi();
  const result = await api.register({ username: '  Artem  ', email: '  Artem@Example.COM ', password: PASSWORD, confirm: PASSWORD });
  assert.equal(result.user.username, 'Artem');
  assert.equal(result.user.email, 'artem@example.com');
  assert.ok(result.token);
  assert.ok(result.user.id);
  assert.equal('passwordHash' in result.user, false, 'хеш не должен уходить на клиент');
});

test('вход по e-mail + паролю; неверный пароль — generic 401', async () => {
  const api = makeApi();
  await api.register({ username: 'Artem', email: 'artem@example.com', password: PASSWORD, confirm: PASSWORD });
  const ok = await api.login({ email: 'ARTEM@example.com', password: PASSWORD });
  assert.equal(ok.user.username, 'Artem');
  await assert.rejects(() => api.login({ email: 'artem@example.com', password: 'wrong' }), (e) => e.status === 401 && /Неверный e-mail или пароль/.test(e.message));
  await assert.rejects(() => api.login({ email: 'nobody@example.com', password: PASSWORD }), (e) => e.status === 401);
});

test('регистрация: валидация e-mail, пароля и подтверждения', async () => {
  const api = makeApi();
  await assert.rejects(() => api.register({ username: 'Good', email: 'bad-email', password: PASSWORD, confirm: PASSWORD }), /e-mail/i);
  await assert.rejects(() => api.register({ username: 'Good', email: 'g@example.com', password: '12345', confirm: '12345' }), /от 6 до 128/);
  await assert.rejects(() => api.register({ username: 'Good', email: 'g@example.com', password: PASSWORD, confirm: 'other123' }), /не совпадают/);
  await assert.rejects(() => api.register({ username: 'ab', email: 'g@example.com', password: PASSWORD, confirm: PASSWORD }), /от 3 до 20/);
});

test('регистрация: занятый ник и занятая почта — 409', async () => {
  const api = makeApi();
  await api.register({ username: 'Taken', email: 't1@example.com', password: PASSWORD, confirm: PASSWORD });
  await assert.rejects(() => api.register({ username: 'TAKEN', email: 't2@example.com', password: PASSWORD, confirm: PASSWORD }), (e) => e.status === 409);
  await assert.rejects(() => api.register({ username: 'Other', email: 'T1@example.com', password: PASSWORD, confirm: PASSWORD }), (e) => e.status === 409);
});

test('повторный вход под тем же ником (другой регистр почты) не дублирует пользователя', async () => {
  const api = makeApi();
  const first = await login(api, 'Artem');
  const second = await login(api, 'artem');
  assert.equal(first.user.id, second.user.id);
});

test('никнейм: пустой, короткий, длинный, нелатинский и с пробелом отклоняются', async () => {
  assert.throws(() => validateUsername('   '), /Введите никнейм/);
  assert.throws(() => validateUsername('ab'), /от 3 до 20/);
  assert.throws(() => validateUsername('a'.repeat(21)), /от 3 до 20/);
  assert.throws(() => validateUsername('Art em'), ApiError);
  assert.throws(() => validateUsername('имя'), ApiError);
  assert.throws(() => validateUsername('art-em'), ApiError);
  assert.equal(validateUsername('art_em1'), 'art_em1');
});

test('категории возвращаются со счётчиком постов', async () => {
  const api = makeApi();
  const categories = await api.listCategories();
  assert.ok(categories.length >= 3);
  for (const category of categories) assert.equal(typeof category.postCount, 'number');
});

test('создание поста добавляет его в ленту первым', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const created = await api.createPost({ title: 'Первый пост', body: 'Текст поста', categoryId: 'general' }, me);
  assert.equal(created.author, 'Artem');
  assert.equal(created.score, 0);

  const posts = await api.listPosts();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].id, created.id);
});

test('пост без текста или с коротким заголовком не создаётся', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  await assert.rejects(() => api.createPost({ title: 'Ок', body: 'текст', categoryId: 'general' }, me), /Заголовок короче/);
  await assert.rejects(() => api.createPost({ title: 'Норм заголовок', body: '   ', categoryId: 'general' }, me), /Напишите текст/);
});

test('слишком длинный заголовок отклоняется', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const title = 'a'.repeat(LIMITS.title.max + 1);
  await assert.rejects(() => api.createPost({ title, body: 'текст', categoryId: 'general' }, me), /длиннее/);
});

test('создание поста без сессии — ошибка 401', async () => {
  const api = makeApi();
  await assert.rejects(() => api.createPost({ title: 'Заголовок', body: 'текст', categoryId: 'general' }, null), (error) => error.status === 401);
});

test('несуществующая категория отклоняется', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  await assert.rejects(() => api.createPost({ title: 'Заголовок', body: 'текст', categoryId: 'nope' }, me), /не существует/);
});

test('фильтрация постов по категории', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  await api.createPost({ title: 'Про код', body: 'текст', categoryId: 'tech' }, me);
  await api.createPost({ title: 'Про игры', body: 'текст', categoryId: 'games' }, me);

  const tech = await api.listPosts({ categoryId: 'tech' });
  assert.equal(tech.length, 1);
  assert.equal(tech[0].categoryId, 'tech');
});

test('удалить можно только свой пост', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const other = await login(api, 'Bogdan');
  const post = await api.createPost({ title: 'Заголовок', body: 'текст', categoryId: 'general' }, me);

  await assert.rejects(() => api.deletePost(post.id, other), (error) => error.status === 403);
  const result = await api.deletePost(post.id, me);
  assert.equal(result.ok, true);
  assert.equal((await api.listPosts()).length, 0);
});

test('демо-данные наполняют пустую базу', async () => {
  const api = makeApi({ seed: true });
  const posts = await api.listPosts();
  assert.ok(posts.length >= 4);
  const dates = posts.map((post) => new Date(post.createdAt).getTime());
  assert.deepEqual(dates, [...dates].sort((a, b) => b - a));
});

test('данные сохраняются между экземплярами API (одно хранилище)', async () => {
  const storage = createMemoryStorage();
  const me = await login(makeApi({ storage }), 'Artem');
  await makeApi({ storage }).createPost({ title: 'Сохраняемый', body: 'текст', categoryId: 'general' }, me);

  const b = makeApi({ storage });
  const posts = await b.listPosts();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].title, 'Сохраняемый');
});

/* ------------------------------------------------------------------ */
/* Голоса                                                              */
/* ------------------------------------------------------------------ */

test('голос: за, снятие повторным кликом, переключение на против', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const post = await api.createPost({ title: 'Пост для голоса', body: 'текст', categoryId: 'general' }, me);

  const up = await api.votePost(post.id, 1, me);
  assert.equal(up.score, 1);
  assert.equal(up.myVote, 1);

  const again = await api.votePost(post.id, 1, me);
  assert.equal(again.score, 0);
  assert.equal(again.myVote, 0);

  await api.votePost(post.id, 1, me);
  const down = await api.votePost(post.id, -1, me);
  assert.equal(down.score, -1);
  assert.equal(down.myVote, -1);
});

test('один пользователь — один голос; второй пользователь меняет счёт', async () => {
  const api = makeApi();
  const a = await login(api, 'Artem');
  const b = await login(api, 'Bogdan');
  const post = await api.createPost({ title: 'Пост', body: 'текст', categoryId: 'general' }, a);

  await api.votePost(post.id, 1, a);
  const both = await api.votePost(post.id, -1, b);
  assert.equal(both.score, 0);
  assert.equal(both.upvotes, 1);
  assert.equal(both.downvotes, 1);
});

test('голос без сессии — 401', async () => {
  const api = makeApi();
  await assert.rejects(() => api.votePost('p_1', 1, null), (error) => error.status === 401);
});

test('сортировка «Топ» ставит посты с большим рейтингом выше', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const low = await api.createPost({ title: 'Слабый пост', body: 'текст', categoryId: 'general' }, me);
  const high = await api.createPost({ title: 'Сильный пост', body: 'текст', categoryId: 'general' }, me);
  await api.votePost(high.id, 1, me);
  const top = await api.listPosts({ sort: 'top' });
  assert.equal(top[0].id, high.id);
  assert.equal(top[top.length - 1].id, low.id);
});

/* ------------------------------------------------------------------ */
/* Комментарии                                                         */
/* ------------------------------------------------------------------ */

test('комментарии: создание, список, удаление только своего', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const other = await login(api, 'Bogdan');
  const post = await api.createPost({ title: 'Пост с комментариями', body: 'текст', categoryId: 'general' }, me);

  const comment = await api.createComment({ postId: post.id, body: 'Первый!' }, me);
  assert.equal(comment.author, 'Artem');
  assert.equal((await api.listComments(post.id)).length, 1);

  const feed = await api.listPosts();
  assert.equal(feed[0].commentCount, 1);

  await assert.rejects(() => api.deleteComment(comment.id, other), (error) => error.status === 403);
  await api.deleteComment(comment.id, me);
  assert.equal((await api.listComments(post.id)).length, 0);
});

test('пустой комментарий отклоняется', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const post = await api.createPost({ title: 'Заголовок поста', body: 'текст', categoryId: 'general' }, me);
  await assert.rejects(() => api.createComment({ postId: post.id, body: '   ' }, me), /Напишите комментарий/);
});

test('удаление поста убирает его комментарии и голоса', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const post = await api.createPost({ title: 'Временный пост', body: 'текст', categoryId: 'general' }, me);
  await api.createComment({ postId: post.id, body: 'текст комментария' }, me);
  await api.votePost(post.id, 1, me);
  await api.deletePost(post.id, me);
  await assert.rejects(() => api.listComments(post.id), (error) => error.status === 404);
  assert.equal((await api.listPosts()).length, 0);
});

/* ------------------------------------------------------------------ */
/* Сообщества                                                          */
/* ------------------------------------------------------------------ */

test('сообщества: создание, список, запрет дублей, создатель — участник', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const created = await api.createCommunity({ name: 'Тестовое', description: 'описание' }, me);
  assert.equal(created.name, 'Тестовое');
  assert.equal(created.creator, 'Artem');
  assert.equal(created.isMember, true);
  assert.equal(created.memberCount, 1);

  const list = await api.listCommunities();
  assert.equal(list.length, 1);

  await assert.rejects(() => api.createCommunity({ name: 'тестовое', description: 'x' }, me), (error) => error.status === 409);
});

test('название и описание сообщества валидируются', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  await assert.rejects(() => api.createCommunity({ name: '  ', description: 'x' }, me), /название/i);
  await assert.rejects(() => api.createCommunity({ name: 'a'.repeat(61), description: 'x' }, me), /от 2 до 60/);
  await assert.rejects(() => api.createCommunity({ name: 'ok', description: '   ' }, me), /описание/i);
});

test('вступление и выход из сообщества меняют счётчик', async () => {
  const api = makeApi();
  const owner = await login(api, 'Artem');
  const other = await login(api, 'Bogdan');
  const community = await api.createCommunity({ name: 'Java', description: 'JVM' }, owner);

  const joined = await api.joinCommunity(community.id, other);
  assert.equal(joined.isMember, true);
  assert.equal(joined.memberCount, 2);

  const left = await api.leaveCommunity(community.id, other);
  assert.equal(left.isMember, false);
  assert.equal(left.memberCount, 1);
});

test('посты сообщества фильтруются и видны на странице сообщества', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  const community = await api.createCommunity({ name: 'Java', description: 'JVM' }, me);
  await api.createPost({ title: 'В сообществе', body: 'текст', categoryId: 'tech', communityId: community.id }, me);
  await api.createPost({ title: 'Вне сообщества', body: 'текст', categoryId: 'tech' }, me);

  const posts = await api.listPosts({ communityId: community.id });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].communityName, 'Java');

  const single = await api.getCommunity(community.id);
  assert.equal(single.postCount, 1);
});

/* ------------------------------------------------------------------ */
/* Профиль                                                             */
/* ------------------------------------------------------------------ */

test('профиль: никнейм, дата регистрации, счётчики постов и комментариев', async () => {
  const api = makeApi();
  const me = await login(api, 'Artem');
  await api.createPost({ title: 'Пост 1', body: 'текст', categoryId: 'general' }, me);
  const post = await api.createPost({ title: 'Пост 2', body: 'текст', categoryId: 'tech' }, me);
  await api.createComment({ postId: post.id, body: 'мой комментарий' }, me);

  const profile = await api.getProfile(me);
  assert.equal(profile.user.username, 'Artem');
  assert.ok(profile.user.createdAt);
  assert.equal(profile.postCount, 2);
  assert.equal(profile.commentCount, 1);
  assert.equal(profile.posts.length, 2);
});

test('профиль требует сессию', async () => {
  const api = makeApi();
  await assert.rejects(() => api.getProfile(null), (error) => error.status === 401);
});
