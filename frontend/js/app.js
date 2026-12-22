/**
 * Точка входа фронтенда ByteForge.
 *
 * Экраны (hash-роутинг):
 *   #/login                — вход по e-mail + пароль
 *   #/register             — регистрация: никнейм, e-mail, пароль
 *   #/forum                — лента постов, фильтр по категориям, сортировка, реклама
 *   #/post/<id>            — пост целиком, голосование, комментарии
 *   #/communities          — список сообществ + создание
 *   #/community/<id>       — страница сообщества с его постами
 *   #/profile              — профиль: никнейм, дата регистрации, счётчики, свои посты
 *
 * Слои:
 *   api.js   — данные (mock / HTTP)
 *   store.js — состояние и сессия
 *   dom.js   — безопасные хелперы рендера (только textContent)
 *   app.js   — этот файл: связывает их и рисует интерфейс
 */

import { CONFIG, THEMES, readTheme, rememberTheme } from './config.js';
import { createApi, LIMITS, validateUsername, validateEmail, validatePassword, validatePasswordConfirm } from './api.js';
import { createStore } from './store.js';
import { el, clear, timeAgo, autoGrow, icon, plural } from './dom.js';

const api = createApi({
  mode: CONFIG.API_MODE,
  baseUrl: CONFIG.API_BASE_URL,
  delay: CONFIG.MOCK_DELAY,
  extensions: CONFIG.EXTENSIONS,
});

const store = createStore();

const dom = {
  authView: document.getElementById('auth-view'),
  forumView: document.getElementById('forum-view'),
  loginForm: document.getElementById('login-form'),
  loginEmail: document.getElementById('login-email'),
  loginPassword: document.getElementById('login-password'),
  loginSubmit: document.getElementById('login-submit'),
  loginError: document.getElementById('login-error'),
  registerForm: document.getElementById('register-form'),
  registerUsername: document.getElementById('register-username'),
  registerEmail: document.getElementById('register-email'),
  registerPassword: document.getElementById('register-password'),
  registerConfirm: document.getElementById('register-confirm'),
  registerSubmit: document.getElementById('register-submit'),
  registerError: document.getElementById('register-error'),
  logoutBtn: document.getElementById('logout-btn'),
  nav: document.getElementById('nav'),
  themeMenu: document.getElementById('theme-menu'),
  themeToggle: document.getElementById('theme-toggle'),
  themeSwitch: document.getElementById('theme-switch'),
  userName: document.getElementById('user-name'),
  userAvatar: document.getElementById('user-avatar'),
  categoryList: document.getElementById('category-list'),
  feed: document.getElementById('feed'),
  feedTitle: document.getElementById('feed-title'),
  feedCount: document.getElementById('feed-count'),
  sortToggle: document.getElementById('sort-toggle'),
  composerModal: document.getElementById('composer-modal'),
  composerClose: document.getElementById('composer-close'),
  composerCancel: document.getElementById('composer-cancel'),
  composer: document.getElementById('composer'),
  composerCategory: document.getElementById('composer-category'),
  composerCommunity: document.getElementById('composer-community'),
  composerTitle: document.getElementById('composer-title'),
  composerBody: document.getElementById('composer-body'),
  composerCounter: document.getElementById('composer-counter'),
  composerError: document.getElementById('composer-error'),
  composerSubmit: document.getElementById('composer-submit'),
  feedView: document.getElementById('feed-view'),
  feedToolbar: document.querySelector('.feed-toolbar'),
  postView: document.getElementById('post-view'),
  communitiesView: document.getElementById('communities-view'),
  profileView: document.getElementById('profile-view'),
  confirmModal: document.getElementById('confirm-modal'),
  confirmTitle: document.getElementById('confirm-title'),
  confirmText: document.getElementById('confirm-text'),
  confirmOk: document.getElementById('confirm-ok'),
  confirmCancel: document.getElementById('confirm-cancel'),
  newPostFab: document.getElementById('new-post-fab'),
  adTop: document.getElementById('ad-top'),
  adSidebar: document.getElementById('ad-sidebar'),
  modeBanner: document.getElementById('mode-banner'),
  toast: document.getElementById('toast'),
};

/** Защита от гонок: ответы устаревших запросов не перерисовывают экран. */
let renderToken = 0;
let toastTimer = null;
/** 'new' | 'top' — сортировка ленты. */
let sortMode = 'new';
/** Кэш сообществ для селектов и списков. */
let communitiesCache = [];
/** Какое сообщество открыто фильтром в composer (null — без сообщества). */
let composerCommunityId = null;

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

/* ---------- Тема оформления (акцент) ---------- */

/** Применяет тему к документу: html[data-theme=…]; «Графит» — без атрибута. */
function applyTheme(id) {
  if (id && THEMES.some((t) => t.id === id)) document.documentElement.dataset.theme = id;
  else delete document.documentElement.dataset.theme;
  try { rememberTheme(id); } catch { /* не критично */ }
  if (dom.themeDots) {
    for (const dot of dom.themeDots.querySelectorAll('.theme-dot')) {
      const key = dot.dataset.themeOption === 'graphite' ? null : dot.dataset.themeOption;
      dot.setAttribute('aria-pressed', String(key === id));
    }
  }
}

function renderThemeMenu() {
  if (!dom.themeMenu) return;
  clear(dom.themeMenu);
  
  const current = readTheme();
  
  for (const theme of THEMES) {
    const key = theme.id ?? 'graphite';
    // Используем CSS-переменные, которые мы определили в стилях
    const dotColor = `var(--dot-${key})`;

    dom.themeMenu.append(
      el('button', {
        class: 'theme-menu__item',
        type: 'button',
        'aria-pressed': String(theme.id === current),
        onclick: () => { applyTheme(theme.id); dom.themeMenu.hidden = true; },
      }, [
        el('span', { class: 'theme-menu__dot', style: `--dot: ${dotColor}` }),
        theme.label
      ])
    );
  }
}

// Заменяем вызов в init:
// dom.themeToggle.onclick = () => dom.themeMenu.hidden = !dom.themeMenu.hidden;
// И при клике вне меню скрываем его.

function initials(name) {
  return String(name ?? '?').trim().charAt(0) || '?';
}

function avatarNode(name, size = '') {
  return el('span', { class: ('avatar ' + size).trim(), 'aria-hidden': 'true' }, initials(name));
}

function myName() {
  return store.state.session?.user?.username ?? '';
}

function myId() {
  return store.state.session?.user?.id ?? null;
}

function isMine(author, authorId) {
  if (authorId && myId()) return String(authorId) === String(myId());
  return Boolean(author) && author.toLowerCase() === myName().toLowerCase();
}

/** Абсолютная дата/время: «16 дек 2026, 14:05». */
function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/* ---------- Рекламный баннер (переиспользуемый компонент) ---------- */

/**
 * AdBanner — заглушка рекламы. Легко заменить на реальный блок.
 * @param {{ variant?: 'top'|'sidebar'|'feed' }} options
 */
function AdBanner({ variant = 'feed' } = {}) {
  return el(
    'div',
    { class: 'ad ad--' + variant, role: 'complementary', 'aria-label': 'Рекламное место' },
    el('span', { class: 'ad__label' }, 'Реклама'),
    el('span', { class: 'ad__text' }, 'Здесь может быть ваша реклама'),
    el('span', { class: 'ad__hint muted' }, 'Место под баннер партнёра'),
  );
}

function renderAds() {
  clear(dom.adTop);
  dom.adTop.append(AdBanner({ variant: 'top' }));
  clear(dom.adSidebar);
  dom.adSidebar.append(AdBanner({ variant: 'sidebar' }));
}

/* ---------- Модальное окно подтверждения ---------- */

let confirmResolver = null;

function confirmDialog({ title = 'Удалить?', text = 'Действие нельзя отменить.', okLabel = 'Удалить' } = {}) {
  dom.confirmTitle.textContent = title;
  dom.confirmText.textContent = text;
  dom.confirmOk.textContent = okLabel;
  dom.confirmModal.hidden = false;
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function closeConfirm(result) {
  dom.confirmModal.hidden = true;
  const resolver = confirmResolver;
  confirmResolver = null;
  if (resolver) resolver(result);
}

dom.confirmOk.addEventListener('click', () => closeConfirm(true));
dom.confirmCancel.addEventListener('click', () => closeConfirm(false));
dom.confirmModal.querySelector('.modal__backdrop').addEventListener('click', () => closeConfirm(false));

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
  const target = '#/' + route;
  if (location.hash === target) render();
  else location.hash = target;
}

function setActiveNav(screen) {
  const map = { forum: 'forum', post: 'forum', communities: 'communities', community: 'communities', profile: 'profile' };
  const active = map[screen] ?? screen;
  for (const link of dom.nav.querySelectorAll('.nav__link')) {
    const target = link.getAttribute('href').replace('#/', '');
    if (target === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

async function render() {
  const { screen, param } = parseRoute();
  const session = store.state.session;

  if (!session) {
    dom.authView.hidden = false;
    dom.forumView.hidden = true;
    const isRegister = screen === 'register';
    if (screen !== 'login' && screen !== 'register') history.replaceState(null, '', '#/login');
    dom.loginForm.hidden = isRegister;
    dom.registerForm.hidden = !isRegister;
    document.title = (isRegister ? 'Регистрация' : 'Вход') + ' — ByteForge';
    const focusEl = isRegister ? dom.registerUsername : dom.loginEmail;
    if (focusEl) focusEl.focus();
    return;
  }

  if (screen === 'login' || screen === 'register') { navigate('forum'); return; }

  dom.authView.hidden = true;
  dom.forumView.hidden = false;
  dom.modeBanner.hidden = api.mode !== 'mock';
  if (api.mode === 'mock') dom.modeBanner.textContent = 'Демо-режим: данные в браузере (mock)';

  renderCurrentUser();
  setActiveNav(screen);

  for (const view of [dom.feedView, dom.postView, dom.communitiesView, dom.profileView]) {
    view.hidden = true;
  }

  const token = ++renderToken;

  try {
    if (!store.state.categories.length) {
      const loaded = await api.listCategories();
      if (token === renderToken) {
        store.setCategories(loaded);
        renderCategories();
      }
    }
  } catch {
    /* ошибку покажет сам экран */
  }

  if (screen === 'post' && param) {
    dom.postView.hidden = false;
    document.title = 'Пост — ByteForge';
    await renderPostDetail(param, token);
    return;
  }

  if (screen === 'community' && param) {
    dom.feedView.hidden = false;
    document.title = 'Сообщество — ByteForge';
    await renderCommunityPage(param, token);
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
  removeCommunityHero();
  document.title = 'ByteForge — форум';
  await renderFeed(token);
}

function renderCurrentUser() {
  const username = myName();
  dom.userName.textContent = username;
  if (dom.userAvatar) dom.userAvatar.textContent = initials(username);
}

/* ------------------------------------------------------------------ */
/* Экран входа                                                         */
/* ------------------------------------------------------------------ */

/** Показ/скрытие пароля по кнопке «Показать». */
for (const btn of document.querySelectorAll('.input-toggle')) {
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.toggle);
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Скрыть' : 'Показать';
    btn.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
  });
}

/** Сброс всех inline-ошибок формы. */
function clearFieldErrors(form) {
  for (const node of form.querySelectorAll('.field__error')) {
    node.textContent = '';
    node.hidden = true;
  }
}
function fieldError(id, message) {
  const node = document.getElementById(id);
  if (node) { node.textContent = message; node.hidden = false; }
}

/** Валидация полей входа с подсветкой ошибок под полями. */
function validateLoginFields() {
  const errors = {};
  try { validateEmail(dom.loginEmail.value); } catch (e) { errors['login-email-error'] = e.message; }
  if (!dom.loginPassword.value) errors['login-password-error'] = 'Введите пароль';
  return errors;
}

/** Валидация полей регистрации. */
function validateRegisterFields() {
  const errors = {};
  try { validateUsername(dom.registerUsername.value); } catch (e) { errors['register-username-error'] = e.message; }
  try { validateEmail(dom.registerEmail.value); } catch (e) { errors['register-email-error'] = e.message; }
  try { validatePassword(dom.registerPassword.value); } catch (e) { errors['register-password-error'] = e.message; }
  try { validatePasswordConfirm(dom.registerPassword.value, dom.registerConfirm.value); } catch (e) { errors['register-confirm-error'] = e.message; }
  return errors;
}

function applyFieldErrors(errors) {
  for (const [id, message] of Object.entries(errors)) fieldError(id, message);
}

dom.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFieldErrors(dom.loginForm);
  showError(dom.loginError, null);

  const fieldErrors = validateLoginFields();
  if (Object.keys(fieldErrors).length) {
    applyFieldErrors(fieldErrors);
    return;
  }

  dom.loginSubmit.disabled = true;
  const label = dom.loginSubmit.textContent;
  dom.loginSubmit.textContent = 'Входим…';

  try {
    const session = await api.login({ email: dom.loginEmail.value, password: dom.loginPassword.value });
    store.setSession(session);
    dom.loginForm.reset();
    toast('Привет, ' + session.user.username);
    navigate('forum');
  } catch (error) {
    if (error.status === 401) showError(dom.loginError, 'Неверный e-mail или пароль');
    else showError(dom.loginError, error.message);
  } finally {
    dom.loginSubmit.disabled = false;
    dom.loginSubmit.textContent = label;
  }
});

dom.registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFieldErrors(dom.registerForm);
  showError(dom.registerError, null);

  const fieldErrors = validateRegisterFields();
  if (Object.keys(fieldErrors).length) {
    applyFieldErrors(fieldErrors);
    return;
  }

  dom.registerSubmit.disabled = true;
  const label = dom.registerSubmit.textContent;
  dom.registerSubmit.textContent = 'Создаём…';

  try {
    const session = await api.register({
      username: dom.registerUsername.value,
      email: dom.registerEmail.value,
      password: dom.registerPassword.value,
      confirm: dom.registerConfirm.value,
    });
    store.setSession(session);
    dom.registerForm.reset();
    toast('Аккаунт ' + session.user.username + ' создан');
    navigate('forum');
  } catch (error) {
    // 409 — занятый ник/почта; 422 — серверная валидация; показываем понятно.
    showError(dom.registerError, error.message);
  } finally {
    dom.registerSubmit.disabled = false;
    dom.registerSubmit.textContent = label;
  }
});

dom.logoutBtn.addEventListener('click', () => {
  store.logout();
  history.replaceState(null, '', '#/login');
  render();
  toast('Вы вышли из аккаунта');
});

// Год в подвале — один раз при старте.
const footYear = document.getElementById('foot-year');
if (footYear) footYear.textContent = String(new Date().getFullYear());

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
      el('option', { value: category.id }, (category.title + ' — ' + (category.description ?? '')).trim()),
    );
  }
  const fallback = activeCategory !== 'all' ? activeCategory : previous;
  if (fallback && categories.some((c) => c.id === fallback)) dom.composerCategory.value = fallback;
}

function selectCategory(categoryId) {
  store.setActiveCategory(categoryId);
  renderCategories();
  const route = parseRoute();
  if (route.screen === 'forum') {
    removeCommunityHero();
    renderFeed(renderToken);
  } else {
    navigate('forum');
  }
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

    const { activeCategory } = store.state;
    const posts = await api.listPosts(
      { categoryId: activeCategory === 'all' ? null : activeCategory, sort: sortMode },
      store.state.session,
    );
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
            'Бэкенд должен быть запущен на ' + CONFIG.API_BASE_URL + '. Без сервера откройте демо: добавьте к адресу ?api=mock.',
          )
        : null,
    ),
  );
}

function renderPosts() {
  const { categories, activeCategory, posts } = store.state;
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
        el('p', {}, category ? 'В категории «' + category.title + '» ещё нет постов.' : 'Напишите первый пост — кнопка «Новый пост» внизу справа.'),
      ),
    );
    return;
  }

  posts.forEach((post, index) => {
    dom.feed.append(postCard(post));
    // Рекламный баннер внутри ленты — после каждого 5-го поста.
    if ((index + 1) % 5 === 0 && index !== posts.length - 1) {
      dom.feed.append(AdBanner({ variant: 'feed' }));
    }
  });
}

/** Общий блок «шапки» карточки поста. */
function postHead(post) {
  const { categories } = store.state;
  const categoryTitle = categories.find((c) => c.id === post.categoryId)?.title ?? '';
  return el(
    'div',
    { class: 'post__head' },
    avatarNode(post.author, 'avatar--sm'),
    el('span', { class: 'post__author' }, post.author),
    el('span', { 'aria-hidden': 'true' }, '·'),
    el('time', { datetime: post.createdAt, title: formatDate(post.createdAt) }, timeAgo(post.createdAt)),
    categoryTitle ? el('span', { class: 'badge' }, categoryTitle) : null,
    post.communityId
      ? el(
          'a',
          { class: 'badge badge--community', href: '#/community/' + encodeURIComponent(post.communityId) },
          post.communityName ?? 'Сообщество',
        )
      : null,
  );
}

/** Карточка поста в ленте. */
function postCard(post) {
  const actions = el('div', { class: 'post__actions' }, voteBox(post), commentCounter(post));
  actions.append(
    el('a', { class: 'post__open', href: '#/post/' + encodeURIComponent(post.id) }, 'Открыть →'),
  );
  if (isMine(post.author, post.authorId)) actions.append(deletePostButton(post));

  return el(
    'article',
    { class: 'card post' },
    postHead(post),
    el('h3', { class: 'post__title' }, el('a', { href: '#/post/' + encodeURIComponent(post.id) }, post.title)),
    el('p', { class: 'post__body' }, post.body),
    actions,
  );
}

function commentCounter(post) {
  return el(
    'a',
    { class: 'action', href: '#/post/' + encodeURIComponent(post.id), 'aria-label': 'Комментарии' },
    icon('comment'),
    String(post.commentCount ?? 0),
  );
}

/** Блок голосования (upvote / downvote). Источник истины — ответ сервера. */
function voteBox(post) {
  const scoreEl = el('span', { class: 'vote__score', 'aria-live': 'polite' }, String(post.score ?? 0));
  const upBtn = el('button', { class: 'vote__btn', type: 'button', 'aria-label': 'Голос за', title: 'Голос за' }, icon('up'));
  const downBtn = el('button', { class: 'vote__btn', type: 'button', 'aria-label': 'Голос против', title: 'Голос против' }, icon('down'));

  const apply = (state) => {
    post.score = Number(state.score ?? 0);
    post.upvotes = Number(state.upvotes ?? 0);
    post.downvotes = Number(state.downvotes ?? 0);
    post.myVote = Number(state.myVote ?? 0);
    scoreEl.textContent = String(post.score);
    upBtn.setAttribute('aria-pressed', String(post.myVote === 1));
    downBtn.setAttribute('aria-pressed', String(post.myVote === -1));
    const inStore = store.state.posts.find((item) => item.id === post.id);
    if (inStore && inStore !== post) Object.assign(inStore, { score: post.score, upvotes: post.upvotes, downvotes: post.downvotes, myVote: post.myVote });
  };

  apply(post);

  const send = async (value) => {
    upBtn.disabled = true;
    downBtn.disabled = true;
    try {
      const result = await api.votePost(post.id, value, store.state.session);
      apply(result);
    } catch (error) {
      toast(error.message, { error: true });
    } finally {
      upBtn.disabled = false;
      downBtn.disabled = false;
    }
  };

  upBtn.addEventListener('click', () => send(post.myVote === 1 ? 0 : 1));
  downBtn.addEventListener('click', () => send(post.myVote === -1 ? 0 : -1));

  return el('div', { class: 'vote' }, upBtn, scoreEl, downBtn);
}

function deletePostButton(post, { onDeleted } = {}) {
  const button = el('button', { class: 'action action--danger', type: 'button' }, icon('trash'), el('span', {}, 'Удалить'));
  button.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Удалить пост?',
      text: 'Пост, его комментарии и голоса будут удалены безвозвратно.',
    });
    if (!ok) return;
    button.disabled = true;
    try {
      await api.deletePost(post.id, store.state.session);
      store.setPosts(store.state.posts.filter((item) => item.id !== post.id));
      toast('Пост удалён');
      if (onDeleted) onDeleted();
      else if (parseRoute().screen === 'profile') renderProfile(renderToken);
      else {
        renderPosts();
        refreshCounts();
      }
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
    const posts = await api.listPosts({ sort: 'new' }, store.state.session);
    if (token !== renderToken) return;
    post = posts.find((item) => item.id === postId);
    store.setPosts(posts);
  } catch (error) {
    if (token !== renderToken) return;
    clear(dom.postView);
    dom.postView.append(
      el('div', { class: 'card state' }, el('p', { class: 'state__title' }, 'Не удалось загрузить пост'), el('p', {}, error?.message ?? 'Неизвестная ошибка')),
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

  const head = el(
    'div',
    { class: 'section-head' },
    el('button', { class: 'section-head__back', type: 'button', onclick: () => navigate('forum') }, icon('back'), 'К ленте'),
  );

  const actions = el('div', { class: 'post__actions' }, voteBox(post), commentCounter(post));
  if (isMine(post.author, post.authorId)) {
    actions.append(deletePostButton(post, { onDeleted: () => navigate('forum') }));
  }

  const full = el(
    'article',
    { class: 'card post-full' },
    postHead(post),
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

  block.append(
    el('h2', { class: 'comments__title' }, icon('comment'), 'Комментарии (' + (post.commentCount ?? 0) + ')'),
  );

  let comments = [];
  try {
    comments = await api.listComments(post.id);
    if (token !== renderToken) return;
  } catch (error) {
    block.append(el('p', { class: 'field__error' }, error.message));
    return;
  }

  if (!comments.length) block.append(el('p', { class: 'muted' }, 'Пока никто не комментировал — будьте первым.'));

  for (const comment of comments) block.append(commentRow(comment, post, block, token));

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
      el('time', { datetime: comment.createdAt, title: formatDate(comment.createdAt) }, timeAgo(comment.createdAt)),
    ),
    el('p', { class: 'comment__body' }, comment.body),
  );

  if (isMine(comment.author, comment.authorId)) {
    const del = el('button', { class: 'comment__del', type: 'button', title: 'Удалить комментарий' }, 'Удалить');
    del.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Удалить комментарий?', text: 'Комментарий будет удалён безвозвратно.' });
      if (!ok) return;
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
  const counter = el('span', { class: 'comment-form__counter' }, '0 / ' + LIMITS.comment.max);
  const error = el('p', { class: 'field__error', role: 'alert', hidden: true });
  const submit = el('button', { class: 'btn btn--primary', type: 'submit' }, icon('send'), 'Отправить');

  input.addEventListener('input', () => {
    autoGrow(input);
    counter.textContent = input.value.length + ' / ' + LIMITS.comment.max;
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
      await api.createComment({ postId: post.id, body: input.value }, store.state.session);
      post.commentCount = (post.commentCount ?? 0) + 1;
      const inStore = store.state.posts.find((item) => item.id === post.id);
      if (inStore) inStore.commentCount = post.commentCount;
      input.value = '';
      toast('Комментарий добавлен');
      await renderComments(post, block, token);
      const fresh = block.querySelector('#comment-input');
      if (fresh) fresh.focus();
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

async function loadCommunities() {
  communitiesCache = await api.listCommunities(store.state.session);
  return communitiesCache;
}

async function renderCommunities(token) {
  clear(dom.communitiesView);

  const form = el(
    'form',
    { class: 'card composer', id: 'community-form', novalidate: true },
    el('div', { class: 'composer__head' }, icon('users'), el('strong', {}, 'Новое сообщество')),
    el('label', { class: 'field' }, el('span', { class: 'field__label' }, 'Название'),
      el('input', { class: 'input', id: 'community-name', type: 'text', maxlength: String(LIMITS.community.nameMax), placeholder: 'Например, Java и JVM' })),
    el('label', { class: 'field' }, el('span', { class: 'field__label' }, 'Описание (обязательно)'),
      el('input', { class: 'input', id: 'community-description', type: 'text', maxlength: String(LIMITS.community.descriptionMax), placeholder: 'О чём сообщество' })),
    el('div', { class: 'composer__foot' },
      el('p', { class: 'field__error', id: 'community-error', role: 'alert', hidden: true }),
      el('button', { class: 'btn btn--primary', id: 'community-submit', type: 'submit' }, 'Создать')),
  );

  const list = el('div', { class: 'communities', id: 'communities-list' });

  dom.communitiesView.append(
    el('div', { class: 'section-head' }, el('h1', { class: 'section-head__title' }, 'Сообщества')),
    form,
    list,
  );
  list.append(el('div', { class: 'card state' }, el('p', { class: 'muted' }, 'Загрузка…')));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = form.querySelector('#community-error');
    const submit = form.querySelector('#community-submit');
    showError(error, null);
    submit.disabled = true;
    try {
      const community = await api.createCommunity(
        { name: form.querySelector('#community-name').value, description: form.querySelector('#community-description').value },
        store.state.session,
      );
      form.querySelector('#community-name').value = '';
      form.querySelector('#community-description').value = '';
      communitiesCache = [community, ...communitiesCache.filter((c) => c.id !== community.id)];
      list.prepend(communityCard(community));
      renderComposerCommunities();
      toast('Сообщество создано');
    } catch (err) {
      showError(error, err.message);
    } finally {
      submit.disabled = false;
    }
  });

  try {
    const communities = await loadCommunities();
    if (token !== renderToken) return;
    clear(list);
    if (!communities.length) {
      list.append(el('div', { class: 'card state' }, el('p', { class: 'state__title' }, 'Сообществ пока нет'), el('p', {}, 'Создайте первое — оно появится здесь.')));
      return;
    }
    for (const community of communities) list.append(communityCard(community));
  } catch (error) {
    if (token !== renderToken) return;
    clear(list);
    list.append(el('div', { class: 'card state' }, el('p', { class: 'state__title' }, 'Не удалось загрузить сообщества'), el('p', {}, error?.message ?? 'Неизвестная ошибка')));
  }
}

function communityCard(community) {
  const joinBtn = el(
    'button',
    { class: community.isMember ? 'btn btn--ghost' : 'btn btn--primary', type: 'button' },
    community.isMember ? 'Вы подписаны' : 'Вступить',
  );
  joinBtn.addEventListener('click', async (event) => {
    event.preventDefault();
    joinBtn.disabled = true;
    try {
      const updated = community.isMember
        ? await api.leaveCommunity(community.id, store.state.session)
        : await api.joinCommunity(community.id, store.state.session);
      Object.assign(community, updated);
      joinBtn.textContent = updated.isMember ? 'Вы подписаны' : 'Вступить';
      joinBtn.className = updated.isMember ? 'btn btn--ghost' : 'btn btn--primary';
      meta.textContent = communityMetaText(updated);
    } catch (error) {
      toast(error.message, { error: true });
    } finally {
      joinBtn.disabled = false;
    }
  });

  const meta = el('p', { class: 'community__meta' }, communityMetaText(community));

  return el(
    'article',
    { class: 'card community' },
    el(
      'a',
      { class: 'community__cover', href: '#/community/' + encodeURIComponent(community.id), 'aria-hidden': 'true' },
      initials(community.name),
    ),
    el('a', { class: 'community__name', href: '#/community/' + encodeURIComponent(community.id) }, community.name),
    community.description ? el('p', { class: 'community__desc' }, community.description) : null,
    meta,
    el('div', { class: 'community__actions' }, joinBtn, el('a', { class: 'btn btn--ghost', href: '#/community/' + encodeURIComponent(community.id) }, 'Открыть')),
  );
}

function communityMetaText(community) {
  return (community.memberCount ?? 0) + ' ' + plural(community.memberCount ?? 0, ['участник', 'участника', 'участников'])
    + ' · ' + (community.postCount ?? 0) + ' ' + plural(community.postCount ?? 0, ['пост', 'поста', 'постов']);
}

/** Убирает шапку сообщества, вставленную перед тулбаром ленты. */
function removeCommunityHero() {
  const old = document.getElementById('community-hero');
  if (old) old.remove();
  const back = document.getElementById('community-back');
  if (back) back.remove();
}

/** Страница сообщества: шапка + посты сообщества. */
async function renderCommunityPage(communityId, token) {
  removeCommunityHero();
  clear(dom.feed);
  dom.feed.append(el('div', { class: 'card state' }, el('p', { class: 'muted' }, 'Загрузка…')));
  dom.feedTitle.textContent = 'Сообщество';
  dom.feedCount.textContent = '0';

  let community;
  try {
    community = await api.getCommunity(communityId, store.state.session);
  } catch (error) {
    if (token !== renderToken) return;
    clear(dom.feed);
    dom.feed.append(el('div', { class: 'card state' }, el('p', { class: 'state__title' }, 'Сообщество не найдено'), el('p', {}, error?.message ?? ''), el('button', { class: 'btn', type: 'button', onclick: () => navigate('communities') }, 'К сообществам')));
    return;
  }
  if (token !== renderToken) return;

  const joinBtn = el(
    'button',
    { class: community.isMember ? 'btn btn--ghost' : 'btn btn--primary', type: 'button' },
    community.isMember ? 'Вы подписаны' : 'Вступить',
  );
  joinBtn.addEventListener('click', async () => {
    joinBtn.disabled = true;
    try {
      const updated = community.isMember
        ? await api.leaveCommunity(community.id, store.state.session)
        : await api.joinCommunity(community.id, store.state.session);
      Object.assign(community, updated);
      joinBtn.textContent = updated.isMember ? 'Вы подписаны' : 'Вступить';
      joinBtn.className = updated.isMember ? 'btn btn--ghost' : 'btn btn--primary';
      const meta = document.getElementById('community-page-meta');
      if (meta) meta.textContent = communityMetaText(updated);
    } catch (error) {
      toast(error.message, { error: true });
    } finally {
      joinBtn.disabled = false;
    }
  });

  const hero = el(
    'section',
    { class: 'card community-hero', id: 'community-hero' },
    el('div', { class: 'community-hero__cover', 'aria-hidden': 'true' }, initials(community.name)),
    el('div', { class: 'community-hero__body' },
      el('h1', { class: 'community-hero__name' }, community.name),
      el('p', { class: 'muted' }, community.description),
      el('p', { class: 'community__meta', id: 'community-page-meta' }, communityMetaText(community)),
    ),
    el('div', { class: 'community-hero__actions' }, joinBtn,
      el('button', { class: 'btn btn--primary', type: 'button', onclick: () => openComposer({ communityId: community.id }) }, '+ Пост'),
    ),
  );

  const back = el(
    'div',
    { class: 'section-head', id: 'community-back' },
    el('button', { class: 'section-head__back', type: 'button', onclick: () => navigate('communities') }, icon('back'), 'К сообществам'),
  );

  // Шапку сообщества вставляем перед тулбаром ленты, сам тулбар остаётся на месте.
  dom.feedToolbar.before(back, hero);
  dom.feedTitle.textContent = community.name;

  try {
    const posts = await api.listPosts({ communityId: community.id, sort: sortMode }, store.state.session);
    if (token !== renderToken) return;
    store.setPosts(posts);
    dom.feedCount.textContent = String(posts.length);
    clear(dom.feed);
    if (!posts.length) {
      dom.feed.append(el('div', { class: 'card state' }, el('p', { class: 'state__title' }, 'Пока нет постов'), el('p', {}, 'Создайте первый пост в этом сообществе.')));
      return;
    }
    posts.forEach((post, index) => {
      dom.feed.append(postCard(post));
      if ((index + 1) % 5 === 0 && index !== posts.length - 1) dom.feed.append(AdBanner({ variant: 'feed' }));
    });
  } catch (error) {
    if (token !== renderToken) return;
    clear(dom.feed);
    dom.feed.append(el('div', { class: 'card state' }, el('p', { class: 'state__title' }, 'Не удалось загрузить посты'), el('p', {}, error?.message ?? '')));
  }
}

/* ------------------------------------------------------------------ */
/* Модальное окно создания поста                                       */
/* ------------------------------------------------------------------ */

function renderComposerCommunities() {
  if (!dom.composerCommunity) return;
  const previous = composerCommunityId ?? dom.composerCommunity.value;
  clear(dom.composerCommunity);
  dom.composerCommunity.append(el('option', { value: '' }, 'Без сообщества'));
  for (const community of communitiesCache) {
    dom.composerCommunity.append(el('option', { value: community.id }, community.name));
  }
  if (previous && communitiesCache.some((c) => c.id === previous)) dom.composerCommunity.value = previous;
}

async function openComposer(opts = {}) {
  if (!store.state.session) {
    history.replaceState(null, '', '#/login');
    render();
    return;
  }
  try {
    await ensureCategories();
    await loadCommunities();
  } catch {
    /* селекты заполнятся тем, что есть */
  }
  renderComposerCommunities();
  if (opts.communityId) {
    composerCommunityId = opts.communityId;
    if (communitiesCache.some((c) => c.id === opts.communityId)) dom.composerCommunity.value = opts.communityId;
  }
  showError(dom.composerError, null);
  dom.composerModal.hidden = false;
  setTimeout(() => dom.composerTitle.focus(), 30);
}

function closeComposer() {
  dom.composerModal.hidden = true;
  dom.composerCommunity.value = '';
  composerCommunityId = null;
}

dom.composerClose.addEventListener('click', closeComposer);
dom.composerCancel.addEventListener('click', closeComposer);
dom.composerModal.querySelector('.modal__backdrop').addEventListener('click', closeComposer);

dom.composerBody.addEventListener('input', () => {
  autoGrow(dom.composerBody);
  const length = dom.composerBody.value.length;
  dom.composerCounter.textContent = length + ' / ' + LIMITS.body.max;
  dom.composerCounter.classList.toggle('counter--limit', length > LIMITS.body.max);
});

dom.composer.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(dom.composerError, null);

  const payload = {
    title: dom.composerTitle.value,
    body: dom.composerBody.value,
    categoryId: dom.composerCategory.value,
    communityId: dom.composerCommunity.value || null,
  };

  dom.composerSubmit.disabled = true;
  dom.composerSubmit.textContent = 'Публикуем…';

  try {
    const post = await api.createPost(payload, store.state.session);
    store.setPosts([post, ...store.state.posts.filter((item) => item.id !== post.id)]);
    dom.composerTitle.value = '';
    dom.composerBody.value = '';
    dom.composerBody.dispatchEvent(new Event('input'));
    closeComposer();
    await refreshCounts();
    toast('Пост опубликован');
    navigate('post/' + post.id);
  } catch (error) {
    showError(dom.composerError, error.message);
  } finally {
    dom.composerSubmit.disabled = false;
    dom.composerSubmit.textContent = 'Опубликовать';
  }
});

dom.newPostFab.addEventListener('click', () => openComposer());

/* ------------------------------------------------------------------ */
/* Сортировка ленты                                                    */
/* ------------------------------------------------------------------ */

for (const button of dom.sortToggle.querySelectorAll('.sort')) {
  button.addEventListener('click', () => {
    sortMode = button.dataset.sort === 'top' ? 'top' : 'new';
    for (const other of dom.sortToggle.querySelectorAll('.sort')) {
      other.setAttribute('aria-pressed', String(other.dataset.sort === sortMode));
    }
    const route = parseRoute();
    if (route.screen === 'forum') renderFeed(renderToken);
    else if (route.screen === 'community' && route.param) renderCommunityPage(route.param, renderToken);
  });
}

/* ------------------------------------------------------------------ */
/* Профиль                                                             */
/* ------------------------------------------------------------------ */

async function renderProfile(token) {
  let profile;
  try {
    profile = await api.getProfile(store.state.session);
  } catch (error) {
    clear(dom.profileView);
    dom.profileView.append(el('div', { class: 'card state' }, el('p', { class: 'state__title' }, 'Не удалось загрузить профиль'), el('p', {}, error?.message ?? '')));
    return;
  }
  if (token !== renderToken) return;

  const user = profile.user ?? {};
  const registered = user.createdAt ? formatDate(user.createdAt) : '—';

  const stat = (label, value) =>
    el('div', { class: 'stat' }, el('span', { class: 'stat__value' }, String(value)), el('span', { class: 'stat__label' }, label));

  clear(dom.profileView);
  dom.profileView.append(
    el(
      'section',
      { class: 'card profile' },
      el(
        'div',
        { class: 'profile__head' },
        avatarNode(user.username ?? myName(), 'avatar--lg'),
        el(
          'div',
          { class: 'profile__info' },
          el('p', { class: 'profile__name' }, user.username ?? myName()),
          el('p', { class: 'profile__meta' }, 'Дата регистрации: ' + registered),
        ),
      ),
      el(
        'div',
        { class: 'profile__stats' },
        stat('Постов', profile.postCount ?? 0),
        stat('Комментариев', profile.commentCount ?? 0),
      ),
    ),
    el('h2', { class: 'feed-head__title profile__section-title' }, 'Мои посты'),
  );

  const mine = profile.posts ?? [];
  if (!mine.length) {
    dom.profileView.append(el('div', { class: 'card state' }, el('p', { class: 'state__title' }, 'Постов пока нет'), el('p', {}, 'Нажмите «Новый пост», чтобы написать первый.')));
    return;
  }

  const list = el('div', { class: 'feed' });
  for (const post of mine) list.append(postCard(post));
  dom.profileView.append(list);
}

/* ------------------------------------------------------------------ */
/* Старт                                                               */
/* ------------------------------------------------------------------ */

renderThemeMenu();

dom.themeToggle.addEventListener('click', () => {
  dom.themeMenu.hidden = !dom.themeMenu.hidden;
  dom.themeToggle.setAttribute('aria-expanded', String(!dom.themeMenu.hidden));
});

document.addEventListener('click', (e) => {
  if (!dom.themeSwitch.contains(e.target)) dom.themeMenu.hidden = true;
});

window.addEventListener('hashchange', render);

store.subscribe(({ session }) => {
  document.body.dataset.auth = session ? 'in' : 'out';
  if (dom.newPostFab) dom.newPostFab.hidden = !session;
});

renderAds();
applyTheme(readTheme());
renderThemeDots();
render();
