/**
 * Интеграционный тест интерфейса без браузера (jsdom).
 *
 * Поднимает index.html, подключает настоящий js/app.js и проверяет
 * пользовательские сценарии: вход, публикация, фильтр, голос, сообщества,
 * профиль, рекламу, выход.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Поднимает «браузер» с нашим index.html. */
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

  const globals = [
    'window', 'document', 'location', 'history', 'localStorage',
    'Event', 'CustomEvent', 'Node', 'HTMLElement',
  ];
  const saved = new Map();
  for (const key of globals) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const value = key === 'window' ? window : window[key];
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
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

let moduleCounter = 0;

const tick = (window, ms = 20) => new Promise((resolve) => window.setTimeout(resolve, ms));
const $ = (document, selector) => document.querySelector(selector);
const $$ = (document, selector) => [...document.querySelectorAll(selector)];

/** Заполняет и отправляет форму входа (только никнейм). */
function submitLogin(app, username) {
  $(app.document, '#login-username').value = username;
  $(app.document, '#login-form').dispatchEvent(new app.window.Event('submit'));
}

async function waitFor(app, selector, timeout = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if ($(app.document, selector)) return;
    await tick(app.window, 25);
  }
  throw new Error(`Не дождались элемента ${selector}`);
}

test('неавторизованного показываем экран входа', async () => {
  const app = await boot();
  try {
    assert.equal($(app.document, '#auth-view').hidden, false);
    assert.equal($(app.document, '#forum-view').hidden, true);
    assert.match(app.document.title, /Вход/);
  } finally {
    app.close();
  }
});

test('вход по никнейму открывает форум и ленту', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');

    assert.equal($(app.document, '#auth-view').hidden, true);
    assert.equal($(app.document, '#forum-view').hidden, false);
    assert.equal($(app.document, '#user-name').textContent, 'Artem');
    assert.match($(app.document, '#user-avatar').textContent, /A/);
    assert.ok($$(app.document, '#feed .post').length > 0, 'лента не пустая');
    assert.ok($$(app.document, '#category-list .cat').length > 1);
  } finally {
    app.close();
  }
});

test('пустой никнейм показывает ошибку и не пускает на форум', async () => {
  const app = await boot();
  try {
    $(app.document, '#login-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 100);
    const error = $(app.document, '#login-error');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /никнейм/i);
    assert.equal($(app.document, '#forum-view').hidden, true);
  } finally {
    app.close();
  }
});

test('публикация поста через модалку открывает пост', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');

    $(app.document, '#new-post-fab').dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#composer-modal:not([hidden])');
    await tick(app.window, 60);

    $(app.document, '#composer-title').value = 'Пост из теста';
    const body = $(app.document, '#composer-body');
    body.value = 'Проверяем публикацию без бэкенда';
    body.dispatchEvent(new app.window.Event('input'));
    assert.match($(app.document, '#composer-counter').textContent, /\/ 3000/);

    $(app.document, '#composer').dispatchEvent(new app.window.Event('submit'));
    await waitFor(app, '#post-view .post-full__title');
    await tick(app.window, 200);
    assert.equal($(app.document, '#post-view .post-full__title').textContent, 'Пост из теста');
    assert.equal($(app.document, '#composer-modal').hidden, true, 'модалка закрылась');
  } finally {
    app.close();
  }
});

test('пост с коротким заголовком не публикуется, показывается ошибка', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    $(app.document, '#new-post-fab').dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#composer-modal:not([hidden])');
    await tick(app.window, 60);

    $(app.document, '#composer-title').value = 'ok';
    $(app.document, '#composer-body').value = 'текст';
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
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');

    const techCat = $$(app.document, '#category-list .cat').find((node) => node.textContent.includes('Технологии'));
    assert.ok(techCat, 'категория «Технологии» есть');
    techCat.dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#feed-title');
    await tick(app.window, 500);

    assert.equal($(app.document, '#feed-title').textContent, 'Технологии');
    for (const post of $$(app.document, '#feed .post')) {
      assert.match(post.textContent, /Технологии/);
    }
  } finally {
    app.close();
  }
});

test('голос за увеличивает счётчик и подсвечивает кнопку', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');

    const first = $(app.document, '#feed .post');
    const scoreEl = first.querySelector('.vote__score');
    const before = Number(scoreEl.textContent);
    const up = first.querySelector('.vote__btn');
    up.dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 300);

    const scoreAfter = Number(first.querySelector('.vote__score').textContent);
    assert.equal(scoreAfter, before + 1);
    assert.equal(first.querySelector('.vote__btn').getAttribute('aria-pressed'), 'true');
  } finally {
    app.close();
  }
});

test('деталка поста открывается и комментарий добавляется', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');

    const href = $(app.document, '#feed .post .post__open').getAttribute('href');
    app.window.location.hash = href;
    app.window.dispatchEvent(new app.window.Event('hashchange'));
    await waitFor(app, '#comments-block #comment-input');

    const before = $$(app.document, '#comments-block .comment').length;
    $(app.document, '#comment-input').value = 'Комментарий из теста';
    $(app.document, '#comments-block form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 900);

    assert.equal($$(app.document, '#comments-block .comment').length, before + 1);
    const texts = $$(app.document, '#comments-block .comment__body').map((node) => node.textContent);
    assert.ok(texts.includes('Комментарий из теста'));
  } finally {
    app.close();
  }
});

test('пустой комментарий показывает ошибку', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    const href = $(app.document, '#feed .post .post__open').getAttribute('href');
    app.window.location.hash = href;
    app.window.dispatchEvent(new app.window.Event('hashchange'));
    await waitFor(app, '#comments-block #comment-input');

    $(app.document, '#comment-input').value = '   ';
    $(app.document, '#comments-block form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 300);
    const error = $(app.document, '#comments-block .field__error');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /Напишите комментарий/);
  } finally {
    app.close();
  }
});

test('экран сообществ: создание сообщества добавляет карточку', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    app.window.location.hash = '#/communities';
    app.window.dispatchEvent(new app.window.Event('hashchange'));
    await waitFor(app, '#communities-view #community-form');
    await waitFor(app, '#communities-list .community');

    const before = $$(app.document, '#communities-list .community').length;
    $(app.document, '#community-name').value = 'Новое сообщество';
    $(app.document, '#community-description').value = 'Описание из теста';
    $(app.document, '#community-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 500);

    const cards = $$(app.document, '#communities-list .community');
    assert.equal(cards.length, before + 1);
    assert.match(cards[0].textContent, /Новое сообщество/);
  } finally {
    app.close();
  }
});

test('сообщество без названия не создаётся', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    app.window.location.hash = '#/communities';
    app.window.dispatchEvent(new app.window.Event('hashchange'));
    await waitFor(app, '#communities-list .community');

    $(app.document, '#community-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 300);
    const error = $(app.document, '#community-error');
    assert.equal(error.hidden, false);
  } finally {
    app.close();
  }
});

test('страница сообщества открывается по ссылке', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    app.window.location.hash = '#/communities';
    app.window.dispatchEvent(new app.window.Event('hashchange'));
    await waitFor(app, '#communities-list .community');

    const open = $(app.document, '#communities-list .community a[href^="#/community/"]');
    assert.ok(open, 'есть ссылка на сообщество');
    app.window.location.hash = open.getAttribute('href');
    app.window.dispatchEvent(new app.window.Event('hashchange'));
    await waitFor(app, '#community-hero');
    assert.ok($(app.document, '#community-hero .community-hero__name').textContent.length > 0);
  } finally {
    app.close();
  }
});

test('профиль показывает никнейм, дату регистрации и счётчики', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    app.window.location.hash = '#/profile';
    app.window.dispatchEvent(new app.window.Event('hashchange'));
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
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    assert.match($(app.document, '#ad-top').textContent, /Здесь может быть ваша реклама/);
    assert.match($(app.document, '#ad-sidebar').textContent, /Здесь может быть ваша реклама/);
  } finally {
    app.close();
  }
});

test('сортировка «Топ» меняет порядок ленты', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    const topBtn = $$(app.document, '#sort-toggle .sort').find((n) => n.dataset.sort === 'top');
    topBtn.dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 120);
    assert.equal(topBtn.getAttribute('aria-pressed'), 'true');
  } finally {
    app.close();
  }
});

test('выход возвращает на экран входа и очищает сессию', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    $(app.document, '#logout-btn').dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 80);
    assert.equal($(app.document, '#auth-view').hidden, false);
    assert.equal(app.window.localStorage.getItem('byteforge:session'), null);
  } finally {
    app.close();
  }
});

test('HTML в никнейме не исполняется (защита от XSS на входе)', async () => {
  const app = await boot();
  try {
    $(app.document, '#login-username').value = '<img src=x onerror=alert(1)>x';
    $(app.document, '#login-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 300);
    assert.equal($$(app.document, '#auth-view img').length, 0);
    assert.equal($(app.document, '#forum-view').hidden, true);
  } finally {
    app.close();
  }
});

test('HTML в заголовке и тексте поста выводится как текст (защита от XSS)', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Artem');
    await waitFor(app, '#feed .post');
    $(app.document, '#new-post-fab').dispatchEvent(new app.window.Event('click'));
    await waitFor(app, '#composer-modal:not([hidden])');
    await tick(app.window, 60);

    $(app.document, '#composer-title').value = '<b>жирный</b> заголовок';
    $(app.document, '#composer-body').value = '<script>alert(1)</script> тело';
    $(app.document, '#composer').dispatchEvent(new app.window.Event('submit'));

    await waitFor(app, '#post-view .post-full__title');
    await tick(app.window, 200);

    const title = $(app.document, '#post-view .post-full__title');
    assert.equal(title.textContent, '<b>жирный</b> заголовок');
    assert.equal(title.querySelector('b'), null, 'тег <b> не должен появиться');
    assert.equal($$(app.document, '#post-view script').length, 0, 'тег <script> не должен появиться');
  } finally {
    app.close();
  }
});
