/**
 * Интеграционный тест интерфейса (jsdom). Поднимает index.html, подключает
 * настоящий js/app.js и проверяет сценарии: регистрация, вход, выход,
 * публикация, фильтр, голос, комментарии, сообщества, профиль, реклама.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let moduleCounter = 0;

async function boot({ hash = '#/login' } = {}) {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: `http://localhost:4173/?api=mock${hash}`,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  window.fetch = () => Promise.reject(new Error('network disabled in tests'));
  window.TextEncoder ??= TextEncoder;

  const globals = ['window', 'document', 'location', 'history', 'localStorage', 'Event', 'CustomEvent', 'Node', 'HTMLElement'];
  const saved = new Map();
  for (const key of globals) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true, writable: true });
  }

  moduleCounter += 1;
  await import(`${pathToFileURL(join(root, 'js/app.js')).href}?boot=${moduleCounter}`);
  await tick(window, 40);

  return {
    window,
    document: window.document,
    close() {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
      dom.window.close();
    },
  };
}

const tick = (window, ms = 20) => new Promise((resolve) => window.setTimeout(resolve, ms));
const $ = (document, selector) => document.querySelector(selector);
const $$ = (document, selector) => [...document.querySelectorAll(selector)];
const setVal = (app, sel, value) => { $(app.document, sel).value = value; };

async function waitFor(app, selector, timeout = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if ($(app.document, selector)) return;
    await tick(app.window, 25);
  }
  throw new Error('Не дождались ' + selector);
}
async function waitGone(app, selector, timeout = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const node = $(app.document, selector);
    if (!node || node.hidden) return;
    await tick(app.window, 25);
  }
  throw new Error('Не исчез ' + selector);
}

async function goRoute(app, route) {
  app.window.location.hash = route;
  app.window.dispatchEvent(new app.window.Event('hashchange'));
  await tick(app.window, 30);
}

/** Переключается на форму регистрации и регистрирует пользователя; ждёт ленты. */
async function registerAndEnter(app, username = 'Artem', email) {
  const mail = email || username.toLowerCase() + '@example.com';
  if (!$(app.document, '#register-form') || $(app.document, '#register-form').hidden) {
    await goRoute(app, '#/register');
    await waitFor(app, '#register-form:not([hidden])');
  }
  setVal(app, '#register-username', username);
  setVal(app, '#register-email', mail);
  setVal(app, '#register-password', 'secret123');
  setVal(app, '#register-confirm', 'secret123');
  $(app.document, '#register-form').dispatchEvent(new app.window.Event('submit'));
  await waitFor(app, '#feed .post');
  await tick(app.window, 150);
}

test('неавторизованного показываем форму входа', async () => {
  const app = await boot();
  try {
    assert.equal($(app.document, '#auth-view').hidden, false);
    assert.equal($(app.document, '#forum-view').hidden, true);
    assert.equal($(app.document, '#login-form').hidden, false);
    assert.match(app.document.title, /Вход/);
  } finally {
    app.close();
  }
});

test('переход на форму регистрации по ссылке', async () => {
  const app = await boot();
  try {
    await goRoute(app, '#/register');
    await waitFor(app, '#register-form:not([hidden])');
    assert.equal($(app.document, '#login-form').hidden, true);
    assert.match(app.document.title, /Регистрация/);
  } finally {
    app.close();
  }
});

test('регистрация открывает форум и ленту', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    assert.equal($(app.document, '#auth-view').hidden, true);
    assert.equal($(app.document, '#forum-view').hidden, false);
    assert.equal($(app.document, '#user-name').textContent, 'Artem');
    assert.ok($$(app.document, '#feed .post').length > 0);
    assert.ok($$(app.document, '#category-list .cat').length > 1);
  } finally {
    app.close();
  }
});

test('регистрация с несовпадающими паролями показывает ошибку под полем', async () => {
  const app = await boot();
  try {
    await goRoute(app, '#/register');
    await waitFor(app, '#register-form:not([hidden])');
    setVal(app, '#register-username', 'Newbie');
    setVal(app, '#register-email', 'newbie@example.com');
    setVal(app, '#register-password', 'secret123');
    setVal(app, '#register-confirm', 'different1');
    $(app.document, '#register-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 200);
    const err = $(app.document, '#register-confirm-error');
    assert.equal(err.hidden, false);
    assert.match(err.textContent, /не совпадают/);
    assert.equal($(app.document, '#forum-view').hidden, true);
  } finally {
    app.close();
  }
});

test('вход с неверным паролем — generic-ошибка, не пускает', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    $(app.document, '#logout-btn').dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#login-form:not([hidden])');
    setVal(app, '#login-email', 'artem@example.com');
    setVal(app, '#login-password', 'wrongpass');
    $(app.document, '#login-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 250);
    const err = $(app.document, '#login-error');
    assert.equal(err.hidden, false);
    assert.match(err.textContent, /Неверный e-mail или пароль/);
    assert.equal($(app.document, '#forum-view').hidden, true);
  } finally {
    app.close();
  }
});

test('вход с верными данными пускает после выхода', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem', 'artem@example.com');
    $(app.document, '#logout-btn').dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#login-form:not([hidden])');
    setVal(app, '#login-email', 'artem@example.com');
    setVal(app, '#login-password', 'secret123');
    $(app.document, '#login-form').dispatchEvent(new app.window.Event('submit'));
    await waitFor(app, '#feed .post');
    assert.equal($(app.document, '#user-name').textContent, 'Artem');
  } finally {
    app.close();
  }
});

test('пустая почта/пароль на входе показывает ошибку', async () => {
  const app = await boot();
  try {
    $(app.document, '#login-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 100);
    assert.equal($(app.document, '#login-email-error').hidden, false);
    assert.equal($(app.document, '#login-password-error').hidden, false);
    assert.equal($(app.document, '#forum-view').hidden, true);
  } finally {
    app.close();
  }
});

test('переключатель «Показать» раскрывает пароль', async () => {
  const app = await boot();
  try {
    const pw = $(app.document, '#login-password');
    assert.equal(pw.type, 'password');
    $(app.document, '.input-toggle[data-toggle="login-password"]').dispatchEvent(new app.window.Event('click'));
    assert.equal(pw.type, 'text');
  } finally {
    app.close();
  }
});

test('публикация поста через модалку открывает пост', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    $(app.document, '#new-post-fab').dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#composer-modal:not([hidden])');
    await tick(app.window, 80);
    setVal(app, '#composer-title', 'Пост из теста');
    const body = $(app.document, '#composer-body');
    body.value = 'Проверяем публикацию';
    body.dispatchEvent(new app.window.Event('input'));
    assert.match($(app.document, '#composer-counter').textContent, /\/ 3000/);
    $(app.document, '#composer').dispatchEvent(new app.window.Event('submit'));
    await waitFor(app, '#post-view .post-full__title');
    await tick(app.window, 200);
    assert.equal($(app.document, '#post-view .post-full__title').textContent, 'Пост из теста');
    assert.equal($(app.document, '#composer-modal').hidden, true);
  } finally {
    app.close();
  }
});

test('пост с коротким заголовком не публикуется', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    $(app.document, '#new-post-fab').dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#composer-modal:not([hidden])');
    await tick(app.window, 80);
    setVal(app, '#composer-title', 'ok');
    setVal(app, '#composer-body', 'текст');
    $(app.document, '#composer').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 400);
    const error = $(app.document, '#composer-error');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /Заголовок/);
  } finally {
    app.close();
  }
});

test('фильтр по категории сужает ленту', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    const techCat = $$(app.document, '#category-list .cat').find((n) => n.textContent.includes('Технологии'));
    assert.ok(techCat);
    techCat.dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#feed-title');
    await tick(app.window, 500);
    assert.equal($(app.document, '#feed-title').textContent, 'Технологии');
    for (const post of $$(app.document, '#feed .post')) assert.match(post.textContent, /Технологии/);
  } finally {
    app.close();
  }
});

test('голос за увеличивает счётчик и подсвечивает кнопку', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    const first = $(app.document, '#feed .post');
    const before = Number(first.querySelector('.vote__score').textContent);
    first.querySelector('.vote__btn').dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 400);
    assert.equal(Number(first.querySelector('.vote__score').textContent), before + 1);
    assert.equal(first.querySelector('.vote__btn').getAttribute('aria-pressed'), 'true');
  } finally {
    app.close();
  }
});

test('деталка поста открывается и комментарий добавляется', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    const href = $(app.document, '#feed .post .post__open').getAttribute('href');
    await goRoute(app, href);
    await waitFor(app, '#comments-block #comment-input');
    const before = $$(app.document, '#comments-block .comment').length;
    setVal(app, '#comment-input', 'Комментарий из теста');
    $(app.document, '#comments-block form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 900);
    assert.equal($$(app.document, '#comments-block .comment').length, before + 1);
    assert.ok($$(app.document, '#comments-block .comment__body').map((n) => n.textContent).includes('Комментарий из теста'));
  } finally {
    app.close();
  }
});

test('пустой комментарий показывает ошибку', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    const href = $(app.document, '#feed .post .post__open').getAttribute('href');
    await goRoute(app, href);
    await waitFor(app, '#comments-block #comment-input');
    setVal(app, '#comment-input', '   ');
    $(app.document, '#comments-block form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 300);
    const error = $(app.document, '#comments-block .field__error');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /Напишите комментарий/);
  } finally {
    app.close();
  }
});

test('сообщества: создание добавляет карточку', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    await goRoute(app, '#/communities');
    await waitFor(app, '#communities-view #community-form');
    await waitFor(app, '#communities-list .community');
    const before = $$(app.document, '#communities-list .community').length;
    setVal(app, '#community-name', 'Новое сообщество');
    setVal(app, '#community-description', 'Описание из теста');
    $(app.document, '#community-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 600);
    const cards = $$(app.document, '#communities-list .community');
    assert.equal(cards.length, before + 1);
    assert.match(cards[0].textContent, /Новое сообщество/);
  } finally {
    app.close();
  }
});

test('страница сообщества открывается по ссылке', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    await goRoute(app, '#/communities');
    await waitFor(app, '#communities-list .community');
    const open = $(app.document, '#communities-list .community a[href^="#/community/"]');
    assert.ok(open);
    await goRoute(app, open.getAttribute('href'));
    await waitFor(app, '#community-hero');
    assert.ok($(app.document, '#community-hero .community-hero__name').textContent.length > 0);
  } finally {
    app.close();
  }
});

test('профиль показывает никнейм, дату регистрации и счётчики', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    await goRoute(app, '#/profile');
    await waitFor(app, '#profile-view .profile');
    assert.equal($(app.document, '#profile-view .profile__name').textContent, 'Artem');
    assert.match($(app.document, '#profile-view .profile__meta').textContent, /Дата регистрации/);
    assert.equal($$(app.document, '#profile-view .stat').length, 2);
  } finally {
    app.close();
  }
});

test('рекламный баннер присутствует на главной', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    assert.match($(app.document, '#ad-top').textContent, /Здесь может быть ваша реклама/);
    assert.match($(app.document, '#ad-sidebar').textContent, /Здесь может быть ваша реклама/);
  } finally {
    app.close();
  }
});

test('сортировка «Топ» переключается', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    const topBtn = $$(app.document, '#sort-toggle .sort').find((n) => n.dataset.sort === 'top');
    topBtn.dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 200);
    assert.equal(topBtn.getAttribute('aria-pressed'), 'true');
  } finally {
    app.close();
  }
});

test('выход возвращает на вход и очищает сессию', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    $(app.document, '#logout-btn').dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 120);
    assert.equal($(app.document, '#auth-view').hidden, false);
    assert.equal(app.window.localStorage.getItem('byteforge:session'), null);
  } finally {
    app.close();
  }
});

test('HTML в e-mail не исполняется (защита от XSS на входе)', async () => {
  const app = await boot();
  try {
    setVal(app, '#login-email', '<img src=x onerror=alert(1)>x');
    setVal(app, '#login-password', 'secret123');
    $(app.document, '#login-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 300);
    assert.equal($$(app.document, '#auth-view img').length, 0);
    assert.equal($(app.document, '#forum-view').hidden, true);
  } finally {
    app.close();
  }
});

test('HTML в заголовке и тексте поста выводится как текст (XSS)', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    $(app.document, '#new-post-fab').dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#composer-modal:not([hidden])');
    await tick(app.window, 80);
    setVal(app, '#composer-title', '<b>жирный</b> заголовок');
    setVal(app, '#composer-body', '<script>alert(1)</script> тело');
    $(app.document, '#composer').dispatchEvent(new app.window.Event('submit'));
    await waitFor(app, '#post-view .post-full__title');
    await tick(app.window, 200);
    const title = $(app.document, '#post-view .post-full__title');
    assert.equal(title.textContent, '<b>жирный</b> заголовок');
    assert.equal(title.querySelector('b'), null);
    assert.equal($$(app.document, '#post-view script').length, 0);
  } finally {
    app.close();
  }
});
test('переключатель тем меняет акцент (5 вариантов)', async () => {
  const app = await boot();
  try {
    await registerAndEnter(app, 'Artem');
    const dots = $$(app.document, '#theme-dots .theme-dot');
    assert.equal(dots.length, 5, 'графит + 4 акцента');
    const teal = dots.find((d) => d.dataset.themeOption === 'teal');
    teal.dispatchEvent(new app.window.Event('click'));
    assert.equal(app.document.documentElement.dataset.theme, 'teal');
    assert.equal(teal.getAttribute('aria-pressed'), 'true');
    const magenta = dots.find((d) => d.dataset.themeOption === 'magenta');
    magenta.dispatchEvent(new app.window.Event('click'));
    assert.equal(app.document.documentElement.dataset.theme, 'magenta');
    assert.equal(magenta.getAttribute('aria-pressed'), 'true');
    assert.equal(teal.getAttribute('aria-pressed'), 'false');
    const graphite = dots.find((d) => d.dataset.themeOption === 'graphite');
    graphite.dispatchEvent(new app.window.Event('click'));
    assert.equal(app.document.documentElement.dataset.theme, undefined);
  } finally {
    app.close();
  }
});
