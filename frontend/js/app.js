/**
 * Точка входа фронтенда ByteForge.
 *
 * Экраны (hash-роутинг):
 *   #/login                — вход по никнейму
 *   #/forum                — лента постов + форма создания поста
 *   #/post/<id>            — пост целиком, комментарии, лайк
 *   #/communities          — список сообществ + создание
 *   #/profile              — профиль текущего пользователя
 *
 * Слои:
 *   api.js   — данные (mock / HTTP)
 *   store.js — состояние и сессия
 *   dom.js   — безопасные хелперы рендера (только textContent)
 *   app.js   — этот файл: связывает их и рисует интерфейс
 */

import { CONFIG } from './config.js';
import { createApi, LIMITS } from './api.js';
import { createStore } from './store.js';
import { el, clear, timeAgo, autoGrow, icon, plural } from './dom.js';

const api = createApi({
  mode: CONFIG.API_MODE,
  baseUrl: CONFIG.API_BASE_URL,
  delay: CONFIG.MOCK_DELAY,
  extensions: CONFIG.API_MODE === 'mock' ? true : CONFIG.EXTENSIONS,
});

const store = createStore();

const dom = {
  authView: document.getElementById('auth-view'),
  forumView: document.getElementById('forum-view'),
  loginForm: document.getElementById('login-form'),
  loginInput: document.getElementById('login-username'),
  passwordInput: document.getElementById('login-password'),
  loginSubmit: document.getElementById('login-submit'),
  authTabs: document.getElementById('auth-tabs'),
  authHint: document.getElementById('auth-hint'),
  loginError: document.getElementById('login-error'),
  logoutBtn: document.getElementById('logout-btn'),
  nav: document.getElementById('nav'),
  userName: document.getElementById('user-name'),
  userAvatar: document.getElementById('user-avatar'),
  categoryList: document.getElementById('category-list'),
  feed: document.getElementById('feed'),
  feedTitle: document.getElementById('feed-title'),
  feedCount: document.getElementById('feed-count'),
  composer: document.getElementById('composer'),
  composerAvatar: document.getElementById('composer-avatar'),
  composerCategory: document.getElementById('composer-category'),
  composerTitle: document.getElementById('composer-title'),
  composerBody: document.getElementById('composer-body'),
  composerCounter: document.getElementById('composer-counter'),
  composerError: document.getElementById('composer-error'),
  composerSubmit: document.getElementById('composer-submit'),
  feedView: document.getElementById('feed-view'),
  postView: document.getElementById('post-view'),
  communitiesView: document.getElementById('communities-view'),
  profileView: document.getElementById('profile-view'),
  modeBanner: document.getElementById('mode-banner'),
  toast: document.getElementById('toast'),
};

/** Защита от гонок: ответы устаревших запросов не перерисовывают экран. */
let renderToken = 0;
let toastTimer = null;
/** 'login' | 'register' — что делает форма входа. */
let authMode = 'login';

/* ------------------------------------------------------------------ */
/* Вспомогательные функции UI                                          */
/* ------------------------------------------------------------------ */

function showError(node, message) {
  if (!node) return;
  node.textContent = message ?? '';
  node.hidden = !message;
}

function toast(message, { error = false } = {}) {
  dom.toast.textContent = message;
  dom.toast.className = error ? 'toast toast--error' : 'toast';
  dom.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    dom.toast.hidden = true;
  }, 2800);
}

function initials(name) {
  return String(name ?? '?').trim().charAt(0) || '?';
}

function avatarNode(name, size = '') {
  return el('span', { class: `avatar ${size}`.trim(), 'aria-hidden': 'true' }, initials(name));
}

function myName() {
  return store.state.session?.user?.username ?? '';
}

function isMine(author) {
  return Boolean(author) && author.toLowerCase() === myName().toLowerCase();
}

/** Плашка «серверный API ещё не готов» для расширений. */
function pendingApiNote(what, routes) {
  return el(
    'p',
    { class: 'comments__hint' },
    `${what}: в интерфейсе всё готово, но бэкенд этих маршрутов пока не имеет (${routes}). `,
    'Демо можно посмотреть в режиме mock: добавьте к адресу ?api=mock.',
  );
}

/* ------------------------------------------------------------------ */
/* Роутинг                                                             */
/* ------------------------------------------------------------------ */

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '') || 'forum';
  const [path, query = ''] = raw.split('?');
  const [screen, param] = path.split('/');
  return { screen: screen || 'forum', param: param ? decodeURIComponent(param) : null, query };
}

function navigate(route) {
  const target = `#/${route}`;
  if (location.hash === target) render();
  else location.hash = target;
}

function setActiveNav(screen) {
  for (const link of dom.nav.querySelectorAll('.nav__link')) {
    const target = link.getAttribute('href').replace('#/', '');
    if (target === screen) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

async function render() {
  const { screen, param } = parseRoute();
  const session = store.state.session;

  if (!session) {
    dom.authView.hidden = false;
    dom.forumView.hidden = true;
    if (screen !== 'login') history.replaceState(null, '', '#/login');
    document.title = 'Вход — ByteForge';
    dom.loginInput.focus();
    return;
  }

  dom.authView.hidden = true;
  dom.forumView.hidden = false;
  dom.modeBanner.hidden = api.mode !== 'mock';
  if (api.mode === 'mock') {
    dom.modeBanner.textContent = 'Демо-режим: данные в браузере (mock)';
  }

  renderCurrentUser();
  setActiveNav(screen);

  for (const view of [dom.feedView, dom.postView, dom.communitiesView, dom.profileView]) {
    view.hidden = true;
  }

  const token = ++renderToken;

  // Категории нужны на любом экране: селект в форме поста и подписи у карточек.
  if (!store.state.categories.length) {
    try {
      const loaded = await api.listCategories();
      if (token === renderToken) {
        store.setCategories(loaded);
        renderCategories();
      }
    } catch {
      /* ошибку покажет сам экран */
    }
  }

  if (screen === 'post' && param) {
    dom.postView.hidden = false;
    document.title = 'Пост — ByteForge';
    await renderPostDetail(param, token);
    return;
  }

  if (screen === 'communities') {
    dom.communitiesView.hidden = false;
    document.title = 'Сообщества — ByteForge';
    await renderCommunities(token);
    return;
  }

  if (screen === 'profile') {
    dom.profileView.hidden = false;
    document.title = 'Профиль — ByteForge';
    await renderProfile(token);
    return;
  }

  dom.feedView.hidden = false;
  document.title = 'ByteForge — форум';
  await renderFeed(token);
}

function renderCurrentUser() {
  const username = myName();
  dom.userName.textContent = username;
  for (const node of [dom.userAvatar, dom.composerAvatar]) {
    if (node) node.textContent = initials(username);
  }
}

/* ------------------------------------------------------------------ */
/* Экран входа                                                         */
/* ------------------------------------------------------------------ */

/** Переключает форму между входом и регистрацией. */
function setAuthMode(mode) {
  authMode = mode === 'register' ? 'register' : 'login';
  const isRegister = authMode === 'register';

  for (const tab of dom.authTabs.querySelectorAll('.tab')) {
    tab.setAttribute('aria-selected', String(tab.dataset.mode === authMode));
  }

  dom.loginSubmit.textContent = isRegister ? 'Зарегистрироваться' : 'Войти';
  dom.passwordInput.setAttribute('autocomplete', isRegister ? 'new-password' : 'current-password');
  dom.authHint.textContent = isRegister
    ? 'Пароль должен содержать от 8 до 128 символов. На сервере он хранится только в виде хеша.'
    : 'Нет аккаунта? Нажмите «Регистрация» — пароль хранится только на сервере в виде хеша.';
  showError(dom.loginError, null);
  dom.loginInput.focus();
}

// Обработчик на каждой вкладке: не зависит от всплытия события.
for (const tab of dom.authTabs.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => setAuthMode(tab.dataset.mode));
}

dom.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(dom.loginError, null);

  const credentials = { username: dom.loginInput.value, password: dom.passwordInput.value };
  dom.loginSubmit.disabled = true;
  const label = dom.loginSubmit.textContent;
  dom.loginSubmit.textContent = authMode === 'register' ? 'Создаём…' : 'Входим…';

  try {
    const session =
      authMode === 'register'
        ? await api.register(credentials)
        : await api.login(credentials);

    store.setSession(session);
    dom.loginInput.value = '';
    dom.passwordInput.value = '';
    toast(
      authMode === 'register'
        ? `Аккаунт ${session.user.username} создан`
        : `Привет, ${session.user.username}`,
    );
    setAuthMode('login');
    navigate('forum');
  } catch (error) {
    showError(dom.loginError, error.message);
    // при неверном пароле удобнее сразу поставить курсор в поле пароля
    if (error.status === 401) dom.passwordInput.select();
  } finally {
    dom.loginSubmit.disabled = false;
    dom.loginSubmit.textContent = label;
  }
});

dom.logoutBtn.addEventListener('click', () => {
  store.logout();
  setAuthMode('login');
  history.replaceState(null, '', '#/login');
  render();
  toast('Вы вышли из аккаунта');
});

/* ------------------------------------------------------------------ */
/* Категории                                                           */
/* ------------------------------------------------------------------ */

function renderCategories() {
  const { categories, activeCategory } = store.state;
  clear(dom.categoryList);

  const total = categories.reduce((sum, category) => sum + (category.postCount ?? 0), 0);
  dom.categoryList.append(
    el(
      'button',
      {
        class: 'cat',
        type: 'button',
        'aria-current': String(activeCategory === 'all'),
        onclick: () => selectCategory('all'),
      },
      el('span', {}, 'Все посты'),
      el('span', { class: 'cat__count' }, String(total)),
    ),
  );

  for (const category of categories) {
    dom.categoryList.append(
      el(
        'button',
        {
          class: 'cat',
          type: 'button',
          'aria-current': String(activeCategory === category.id),
          title: category.description ?? '',
          onclick: () => selectCategory(category.id),
        },
        el('span', {}, category.title),
        el('span', { class: 'cat__count' }, String(category.postCount ?? 0)),
      ),
    );
  }

  const previous = dom.composerCategory.value;
  clear(dom.composerCategory);
  for (const category of categories) {
    dom.composerCategory.append(
      el('option', { value: category.id }, `${category.title} — ${category.description ?? ''}`.trim()),
    );
  }
  const fallback = activeCategory !== 'all' ? activeCategory : previous;
  if (fallback && categories.some((c) => c.id === fallback)) {
    dom.composerCategory.value = fallback;
  }
}

function selectCategory(categoryId) {
  store.setActiveCategory(categoryId);
  renderCategories();
  renderPosts();
}

async function ensureCategories() {
  if (store.state.categories.length) return store.state.categories;
  const loaded = await api.listCategories();
  store.setCategories(loaded);
  renderCategories();
  return loaded;
}

/* ------------------------------------------------------------------ */
/* Лента                                                               */
/* ------------------------------------------------------------------ */

async function renderFeed(token) {
  try {
    await ensureCategories();
    if (token !== renderToken) return;

    const posts = await api.listPosts({}, store.state.session);
    if (token !== renderToken) return;

    store.setPosts(posts);
    store.setError(null);
    renderPosts();
  } catch (error) {
    if (token === renderToken) renderFeedError(error);
  }
}

function renderFeedError(error) {
  store.setError(error);
  clear(dom.feed);
  dom.feed.append(
    el(
      'div',
      { class: 'card state' },
      el('p', { class: 'state__title' }, 'Не удалось загрузить посты'),
      el('p', {}, error?.message ?? 'Неизвестная ошибка'),
      api.mode === 'rest'
        ? el(
            'p',
            { class: 'comments__hint' },
            'Бэкенд должен быть запущен на ',
            CONFIG.API_BASE_URL,
            '. Без сервера можно открыть демо: добавьте к адресу ?api=mock.',
          )
        : null,
    ),
  );
}

function visiblePosts() {
  const { posts, activeCategory } = store.state;
  return activeCategory === 'all' ? posts : posts.filter((post) => post.categoryId === activeCategory);
}

function renderPosts() {
  const { categories, activeCategory } = store.state;
  const posts = visiblePosts();
  const category = categories.find((c) => c.id === activeCategory);

  dom.feedTitle.textContent = category ? category.title : 'Все посты';
  dom.feedCount.textContent = String(posts.length);

  clear(dom.feed);

  if (!posts.length) {
    dom.feed.append(
      el(
        'div',
        { class: 'card state' },
        el('p', { class: 'state__title' }, 'Здесь пока пусто'),
        el(
          'p',
          {},
          category ? `В категории «${category.title}» ещё нет постов.` : 'Напишите первый пост выше.',
        ),
      ),
    );
    return;
  }

  for (const post of posts) {
    dom.feed.append(postCard(post));
  }
}

/** Карточка поста в ленте. */
function postCard(post) {
  const { categories } = store.state;
  const categoryTitle = categories.find((c) => c.id === post.categoryId)?.title ?? post.categoryTitle ?? '';

  const actions = el('div', { class: 'post__actions' }, likeButton(post));
  actions.append(commentCounter(post));
  actions.append(
    el(
      'a',
      { class: 'post__open', href: `#/post/${encodeURIComponent(post.id)}` },
      'Открыть →',
    ),
  );

  if (isMine(post.author)) actions.append(deletePostButton(post));

  return el(
    'article',
    { class: 'card post' },
    el(
      'div',
      { class: 'post__head' },
      avatarNode(post.author, 'avatar--sm'),
      el('span', { class: 'post__author' }, post.author),
      el('span', { 'aria-hidden': 'true' }, '·'),
      el('time', { datetime: post.createdAt }, timeAgo(post.createdAt)),
      categoryTitle ? el('span', { class: 'badge' }, categoryTitle) : null,
    ),
    el('h3', { class: 'post__title' }, post.title),
    el('p', { class: 'post__body' }, post.body),
    actions,
  );
}

function commentCounter(post) {
  return el(
    'a',
    { class: 'action', href: `#/post/${encodeURIComponent(post.id)}` },
    icon('comment'),
    `${post.commentCount ?? 0}`,
  );
}

/** Кнопка лайка: единственный источник истины — ответ сервера. */
function likeButton(post) {
  const button = el(
    'button',
    {
      class: 'action',
      type: 'button',
      'aria-pressed': String(Boolean(post.likedByMe)),
      'aria-label': 'Поставить или убрать лайк',
      title: api.extensions ? 'Поставить или убрать лайк' : 'Лайки: серверный API ещё не готов',
    },
    icon('heart'),
  );
  const label = el('span', {}, String(post.likeCount ?? 0));
  button.append(label);

  if (!api.extensions) {
    button.disabled = true;
    return button;
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      // Источник истины — ответ сервера: { liked, likeCount }.
      const result = await api.toggleLike(post.id, store.state.session);
      const likeCount = Number(result.likeCount ?? 0);
      const liked = Boolean(result.liked);

      post.likeCount = likeCount;
      post.likedByMe = liked;
      label.textContent = String(likeCount);
      button.setAttribute('aria-pressed', String(liked));
      button.setAttribute('aria-label', liked ? 'Убрать лайк' : 'Поставить лайк');

      const inStore = store.state.posts.find((item) => item.id === post.id);
      if (inStore) Object.assign(inStore, { likeCount, likedByMe: liked });
    } catch (error) {
      toast(error.message, { error: true });
    } finally {
      button.disabled = false;
    }
  });

  return button;
}

function deletePostButton(post, { onDeleted } = {}) {
  const button = el('button', { class: 'action', type: 'button', 'data-armed': 'false' }, icon('trash'));
  const label = el('span', {}, 'Удалить');
  button.append(label);
  let armed = false;

  button.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      button.dataset.armed = 'true';
      label.textContent = 'Точно удалить?';
      setTimeout(() => {
        armed = false;
        button.dataset.armed = 'false';
        label.textContent = 'Удалить';
      }, 3500);
      return;
    }

    button.disabled = true;
    try {
      await api.deletePost(post.id, store.state.session);
      store.setPosts(store.state.posts.filter((item) => item.id !== post.id));
      await refreshCounts();
      toast('Пост удалён');
      if (onDeleted) onDeleted();
      else renderPosts();
    } catch (error) {
      button.disabled = false;
      toast(error.message, { error: true });
    }
  });

  return button;
}

async function refreshCounts() {
  try {
    store.setCategories(await api.listCategories());
    renderCategories();
  } catch {
    /* счётчики не критичны */
  }
}

/* ------------------------------------------------------------------ */
/* Детальная страница поста                                            */
/* ------------------------------------------------------------------ */

async function renderPostDetail(postId, token) {
  clear(dom.postView);
  dom.postView.append(el('div', { class: 'skeleton', style: 'height:140px' }));

  let post;
  try {
    const posts = await api.listPosts({}, store.state.session);
    if (token !== renderToken) return;
    post = posts.find((item) => item.id === postId);
    store.setPosts(posts);
  } catch (error) {
    if (token !== renderToken) return;
    clear(dom.postView);
    dom.postView.append(
      el(
        'div',
        { class: 'card state' },
        el('p', { class: 'state__title' }, 'Не удалось загрузить пост'),
        el('p', {}, error?.message ?? 'Неизвестная ошибка'),
      ),
    );
    return;
  }

  if (!post) {
    clear(dom.postView);
    dom.postView.append(
      el(
        'div',
        { class: 'card state' },
        el('p', { class: 'state__title' }, 'Пост не найден'),
        el('p', {}, 'Возможно, его удалили.'),
        el('button', { class: 'btn', type: 'button', onclick: () => navigate('forum') }, 'К ленте'),
      ),
    );
    return;
  }

  const categoryTitle =
    store.state.categories.find((c) => c.id === post.categoryId)?.title ?? post.categoryTitle ?? '';

  const head = el(
    'div',
    { class: 'section-head' },
    el(
      'button',
      { class: 'section-head__back', type: 'button', onclick: () => navigate('forum') },
      icon('back'),
      'К ленте',
    ),
  );

  const actions = el('div', { class: 'post__actions' }, likeButton(post), commentCounter(post));
  if (isMine(post.author)) {
    actions.append(
      deletePostButton(post, {
        onDeleted: () => {
          navigate('forum');
        },
      }),
    );
  }

  const full = el(
    'article',
    { class: 'card post-full' },
    el(
      'div',
      { class: 'post__head' },
      avatarNode(post.author, 'avatar--sm'),
      el('span', { class: 'post__author' }, post.author),
      el('span', { 'aria-hidden': 'true' }, '·'),
      el('time', { datetime: post.createdAt }, timeAgo(post.createdAt)),
      categoryTitle ? el('span', { class: 'badge' }, categoryTitle) : null,
    ),
    el('h1', { class: 'post-full__title' }, post.title),
    el('p', { class: 'post-full__body' }, post.body),
    actions,
  );

  const commentsBlock = el('section', { class: 'card comments', id: 'comments-block' });

  clear(dom.postView);
  dom.postView.append(head, full, commentsBlock);

  await renderComments(post, commentsBlock, token);
}

async function renderComments(post, block, token) {
  clear(block);

  const title = el(
    'h2',
    { class: 'comments__title' },
    icon('comment'),
    api.extensions ? `Комментарии (${post.commentCount ?? 0})` : 'Комментарии',
  );
  block.append(title);

  if (!api.extensions) {
    block.append(
      pendingApiNote('Комментарии', 'GET/POST /posts/:id/comments, DELETE /comments/:id'),
    );
    return;
  }

  let comments = [];
  try {
    comments = await api.listComments(post.id);
    if (token !== renderToken) return;
  } catch (error) {
    block.append(
      el('p', { class: 'field__error' }, error.message),
      el('p', { class: 'muted' }, 'Попробуйте обновить страницу.'),
    );
    return;
  }

  if (!comments.length) {
    block.append(el('p', { class: 'muted' }, 'Пока никто не комментировал — будьте первым.'));
  }

  for (const comment of comments) {
    block.append(commentRow(comment, post, block, token));
  }

  block.append(commentForm(post, block, token));
}

function commentRow(comment, post, block, token) {
  const row = el(
    'div',
    { class: 'comment' },
    el(
      'div',
      { class: 'comment__head' },
      avatarNode(comment.author, 'avatar--sm'),
      el('span', { class: 'comment__author' }, comment.author),
      el('time', { datetime: comment.createdAt }, timeAgo(comment.createdAt)),
    ),
    el('p', { class: 'comment__body' }, comment.body),
  );

  if (isMine(comment.author)) {
    const del = el('button', { class: 'comment__del', type: 'button', title: 'Удалить комментарий' }, 'Удалить');
    del.addEventListener('click', async () => {
      del.disabled = true;
      try {
        await api.deleteComment(comment.id, store.state.session);
        post.commentCount = Math.max(0, (post.commentCount ?? 1) - 1);
        const inStore = store.state.posts.find((item) => item.id === post.id);
        if (inStore) inStore.commentCount = post.commentCount;
        toast('Комментарий удалён');
        await renderComments(post, block, token);
      } catch (error) {
        del.disabled = false;
        toast(error.message, { error: true });
      }
    });
    row.querySelector('.comment__head').append(del);
  }

  return row;
}

function commentForm(post, block, token) {
  const input = el('textarea', {
    class: 'input input--area',
    rows: 2,
    id: 'comment-input',
    maxlength: String(LIMITS.comment.max),
    placeholder: 'Написать комментарий…',
    'aria-label': 'Текст комментария',
  });

  const counter = el('span', { class: 'comment-form__counter' }, `0 / ${LIMITS.comment.max}`);
  const error = el('p', { class: 'field__error', role: 'alert', hidden: true });
  const submit = el('button', { class: 'btn btn--primary', type: 'submit' }, icon('send'), 'Отправить');

  input.addEventListener('input', () => {
    autoGrow(input);
    counter.textContent = `${input.value.length} / ${LIMITS.comment.max}`;
  });

  const form = el(
    'form',
    { class: 'comment-form', novalidate: true },
    el('div', { style: 'flex:1' }, input, el('div', { class: 'comment-form__counter' }, counter), error),
    submit,
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError(error, null);
    submit.disabled = true;

    try {
      const comment = await api.createComment(
        { postId: post.id, body: input.value },
        store.state.session,
      );
      post.commentCount = (post.commentCount ?? 0) + 1;
      const inStore = store.state.posts.find((item) => item.id === post.id);
      if (inStore) inStore.commentCount = post.commentCount;
      input.value = '';
      toast('Комментарий добавлен');
      await renderComments(post, block, token);
      const fresh = block.querySelector('#comment-input');
      if (fresh) fresh.focus();
      void comment;
    } catch (err) {
      showError(error, err.message);
    } finally {
      submit.disabled = false;
    }
  });

  return form;
}

/* ------------------------------------------------------------------ */
/* Сообщества                                                          */
/* ------------------------------------------------------------------ */

async function renderCommunities(token) {
  clear(dom.communitiesView);

  const form = el(
    'form',
    { class: 'card composer', id: 'community-form', novalidate: true },
    el('div', { class: 'composer__head' }, icon('users'), el('strong', {}, 'Новое сообщество')),
    el(
      'label',
      { class: 'field' },
      el('span', { class: 'field__label' }, 'Название'),
      el('input', {
        class: 'input',
        id: 'community-name',
        type: 'text',
        maxlength: String(LIMITS.community.nameMax),
        placeholder: 'Например, Java и JVM',
      }),
    ),
    el(
      'label',
      { class: 'field' },
      el('span', { class: 'field__label' }, 'Описание (обязательно)'),
      el('input', {
        class: 'input',
        id: 'community-description',
        type: 'text',
        maxlength: String(LIMITS.community.descriptionMax),
        placeholder: 'О чём сообщество',
      }),
    ),
    el(
      'div',
      { class: 'composer__foot' },
      el('p', { class: 'field__error', id: 'community-error', role: 'alert', hidden: true }),
      el('button', { class: 'btn btn--primary', id: 'community-submit', type: 'submit' }, 'Создать'),
    ),
  );

  const list = el('div', { class: 'communities', id: 'communities-list' });

  clear(dom.communitiesView);
  dom.communitiesView.append(
    el('div', { class: 'section-head' }, el('h1', { class: 'section-head__title' }, 'Сообщества')),
    api.extensions
      ? form
      : el(
          'div',
          { class: 'card', style: 'padding:14px;margin-bottom:12px' },
          pendingApiNote('Сообщества', 'GET/POST /communities'),
        ),
    list,
  );
  list.append(el('div', { class: 'card state' }, el('p', { class: 'muted' }, 'Загрузка…')));

  if (api.extensions) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const error = form.querySelector('#community-error');
      const submit = form.querySelector('#community-submit');
      showError(error, null);
      submit.disabled = true;

      try {
        const community = await api.createCommunity(
          {
            name: form.querySelector('#community-name').value,
            description: form.querySelector('#community-description').value,
          },
          store.state.session,
        );
        form.querySelector('#community-name').value = '';
        form.querySelector('#community-description').value = '';
        list.prepend(communityCard(community));
        toast('Сообщество создано');
      } catch (err) {
        showError(error, err.message);
      } finally {
        submit.disabled = false;
      }
    });
  }

  try {
    const communities = await api.listCommunities();
    if (token !== renderToken) return;
    clear(list);

    if (!communities.length) {
      list.append(
        el(
          'div',
          { class: 'card state' },
          el('p', { class: 'state__title' }, 'Сообществ пока нет'),
          el('p', {}, 'Создайте первое — оно появится здесь.'),
        ),
      );
      return;
    }

    for (const community of communities) list.append(communityCard(community));
  } catch (error) {
    if (token !== renderToken) return;
    clear(list);
    list.append(
      el(
        'div',
        { class: 'card state' },
        el('p', { class: 'state__title' }, 'Не удалось загрузить сообщества'),
        el('p', {}, error?.message ?? 'Неизвестная ошибка'),
      ),
    );
  }
}

function communityCard(community) {
  return el(
    'article',
    { class: 'card community' },
    el(
      'h3',
      { class: 'community__name' },
      el('span', { class: 'community__mark', 'aria-hidden': 'true' }, initials(community.name)),
      community.name,
    ),
    community.description
      ? el('p', { class: 'community__desc' }, community.description)
      : el('p', { class: 'community__desc muted' }, 'Без описания'),
    el(
      'p',
      { class: 'community__meta' },
      `Создал ${community.creator ?? community.author ?? '—'} · ${timeAgo(community.createdAt)}`,
    ),
  );
}

/* ------------------------------------------------------------------ */
/* Создание поста                                                      */
/* ------------------------------------------------------------------ */

dom.composerBody.addEventListener('input', () => {
  autoGrow(dom.composerBody);
  const length = dom.composerBody.value.length;
  dom.composerCounter.textContent = `${length} / ${LIMITS.body.max}`;
  dom.composerCounter.classList.toggle('counter--limit', length > LIMITS.body.max);
});

dom.composer.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(dom.composerError, null);

  const payload = {
    title: dom.composerTitle.value,
    body: dom.composerBody.value,
    categoryId: dom.composerCategory.value,
  };

  dom.composerSubmit.disabled = true;
  dom.composerSubmit.textContent = 'Публикуем…';

  try {
    const post = await api.createPost(payload, store.state.session);
    store.setPosts([post, ...store.state.posts.filter((item) => item.id !== post.id)]);
    dom.composerTitle.value = '';
    dom.composerBody.value = '';
    dom.composerBody.dispatchEvent(new Event('input'));
    autoGrow(dom.composerBody);
    await refreshCounts();
    if (parseRoute().screen === 'forum') renderPosts();
    toast('Пост опубликован');
    dom.composerTitle.focus();
  } catch (error) {
    showError(dom.composerError, error.message);
  } finally {
    dom.composerSubmit.disabled = false;
    dom.composerSubmit.textContent = 'Опубликовать';
  }
});

/* ------------------------------------------------------------------ */
/* Профиль                                                             */
/* ------------------------------------------------------------------ */

async function renderProfile(token) {
  let posts = store.state.posts;
  try {
    posts = await api.listPosts({}, store.state.session);
    if (token !== renderToken) return;
    store.setPosts(posts);
  } catch {
    /* показываем то, что уже загружено */
  }

  const username = myName();
  const mine = posts.filter((post) => isMine(post.author));

  clear(dom.profileView);
  dom.profileView.append(
    el(
      'section',
      { class: 'card profile' },
      el(
        'div',
        { class: 'profile__head' },
        avatarNode(username, 'avatar--lg'),
        el(
          'div',
          {},
          el('p', { class: 'profile__name' }, username),
          el('p', { class: 'profile__meta' }, `Постов: ${mine.length}`),
          el('p', { class: 'profile__meta' }, 'Никнейм: вход по имени, без пароля'),
        ),
      ),
    ),
    el('h2', { class: 'feed-head__title', style: 'margin:0 0 10px' }, 'Мои посты'),
  );

  if (!mine.length) {
    dom.profileView.append(
      el(
        'div',
        { class: 'card state' },
        el('p', { class: 'state__title' }, 'Постов пока нет'),
        el('p', {}, 'Вернитесь на ленту и напишите первый.'),
      ),
    );
    return;
  }

  const list = el('div', { class: 'feed' });
  for (const post of mine) list.append(postCard(post));
  dom.profileView.append(list);
}

/* ------------------------------------------------------------------ */
/* Старт                                                               */
/* ------------------------------------------------------------------ */

window.addEventListener('hashchange', render);

store.subscribe(({ session }) => {
  document.body.dataset.auth = session ? 'in' : 'out';
});

render();
