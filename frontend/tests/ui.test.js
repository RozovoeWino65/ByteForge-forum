/**
 * Интеграционный тест интерфейса без браузера (jsdom).
 *
 * Поднимает index.html, подключает настоящий js/app.js и проверяет
 * пользовательские сценарии: вход, публикация поста, фильтр, выход.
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
  // Тесты гоняют интерфейс в mock-режиме: сервер не нужен, данные в localStorage.
  const dom = new JSDOM(html, {
    url: `http://localhost:4173/?api=mock${hash}`,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });

  const { window } = dom;
  // jsdom не реализует часть API — добавляем минимальные заглушки.
  window.fetch = () => Promise.reject(new Error('network disabled in tests'));
  window.TextEncoder ??= TextEncoder;

  // app.js использует глобальные document/location/localStorage — подставляем.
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

  // Кэш ESM сбрасываем: каждому «браузеру» нужен свой экземпляр app.js.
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

const tick = (window, ms = 20) =>
  new Promise((resolve) => window.setTimeout(resolve, ms));

const $ = (document, selector) => document.querySelector(selector);

/** Демо-пароль сид-пользователей в mock-режиме. */
const PASSWORD = 'demo-12345';

/** Заполняет и отправляет форму входа. */
function submitLogin(app, username, password = PASSWORD) {
  $(app.document, '#login-username').value = username;
  $(app.document, '#login-password').value = password;
  $(app.document, '#login-form').dispatchEvent(new app.window.Event('submit'));
}

/** Ждёт, пока в DOM появится элемент (мок-API отвечает с задержкой). */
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
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    assert.equal($(app.document, '#auth-view').hidden, true);
    assert.equal($(app.document, '#forum-view').hidden, false);
    assert.equal($(app.document, '#user-name').textContent, 'Артём');
    assert.match($(app.document, '#user-avatar').textContent, /А/);
    assert.ok(app.document.querySelectorAll('#feed .post').length > 0, 'лента не пустая');
    assert.ok(app.document.querySelectorAll('#category-list .cat').length > 1);
  } finally {
    app.close();
  }
});

test('пустой никнейм показывает ошибку и не пускает на форум', async () => {
  const app = await boot();
  try {
    $(app.document, '#login-password').value = PASSWORD;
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

test('публикация поста добавляет карточку в ленту', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    const before = app.document.querySelectorAll('#feed .post').length;

    $(app.document, '#composer-title').value = 'Пост из теста';
    const body = $(app.document, '#composer-body');
    body.value = 'Проверяем публикацию без бэкенда';
    body.dispatchEvent(new app.window.Event('input'));

    assert.match($(app.document, '#composer-counter').textContent, /\/ 3000/);

    $(app.document, '#composer').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 700);

    const posts = app.document.querySelectorAll('#feed .post');
    assert.equal(posts.length, before + 1);
    assert.equal(posts[0].querySelector('.post__title').textContent, 'Пост из теста');
    assert.equal($(app.document, '#composer-title').value, '');
  } finally {
    app.close();
  }
});

test('пост с коротким заголовком не публикуется, показывается ошибка', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    const before = app.document.querySelectorAll('#feed .post').length;
    $(app.document, '#composer-title').value = 'ok';
    $(app.document, '#composer-body').value = 'текст';
    $(app.document, '#composer').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 700);

    const error = $(app.document, '#composer-error');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /Заголовок/);
    assert.equal(app.document.querySelectorAll('#feed .post').length, before);
  } finally {
    app.close();
  }
});

test('фильтр по категории сужает ленту', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    const cats = [...app.document.querySelectorAll('#category-list .cat')];
    const techCat = cats.find((node) => node.textContent.includes('Технологии'));
    assert.ok(techCat, 'категория «Технологии» есть');
    techCat.dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 60);

    assert.equal($(app.document, '#feed-title').textContent, 'Технологии');
    for (const post of app.document.querySelectorAll('#feed .post')) {
      assert.match(post.textContent, /Технологии/);
    }
  } finally {
    app.close();
  }
});

test('выход возвращает на экран входа и очищает сессию', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    $(app.document, '#logout-btn').dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 60);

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
    $(app.document, '#login-password').value = PASSWORD;
    $(app.document, '#login-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 500);

    // невалидный никнейм (спецсимволы) — остаёмся на входе, инъекции нет
    assert.equal(app.document.querySelectorAll('#auth-view img').length, 0);
    assert.equal($(app.document, '#forum-view').hidden, true);
  } finally {
    app.close();
  }
});

test('HTML в заголовке и тексте поста выводится как текст (защита от XSS)', async () => {
  const app = await boot();
  try {
    $(app.document, '#tab-register').dispatchEvent(new app.window.Event('click'));
    submitLogin(app, 'b0b', 'пароль12345');
    // ждём именно ленту: форма композера есть в HTML и до входа, просто скрыта
    await waitFor(app, '#feed .post');

    $(app.document, '#composer-title').value = '<b>жирный</b> заголовок';
    $(app.document, '#composer-body').value = '<script>alert(1)</script> тело';
    $(app.document, '#composer').dispatchEvent(new app.window.Event('submit'));

    await waitFor(app, '#feed .post');
    await tick(app.window, 600);

    const title = app.document.querySelector('#feed .post .post__title');
    assert.equal(title.textContent, '<b>жирный</b> заголовок');
    assert.equal(title.querySelector('b'), null, 'тег <b> не должен появиться в DOM');
    assert.equal(app.document.querySelectorAll('#feed script').length, 0, 'тег <script> не должен появиться');
    const body = app.document.querySelector('#feed .post .post__body');
    assert.equal(body.textContent, '<script>alert(1)</script> тело');
  } finally {
    app.close();
  }
});

/* ------------------------------------------------------------------ */
/* Деталка поста, комментарии, лайки, сообщества                       */
/* ------------------------------------------------------------------ */

/** Вход + переход на указанный маршрут. */
async function loginAndGo(app, route) {
  submitLogin(app, 'Артём');
  await waitFor(app, '#feed .post');
  app.window.location.hash = route;
  app.window.dispatchEvent(new app.window.Event('hashchange'));
}

test('деталка поста открывается по клику из ленты', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    const open = $(app.document, '#feed .post .post__open');
    assert.ok(open, 'есть ссылка «Открыть»');
    app.window.location.hash = open.getAttribute('href');
    app.window.dispatchEvent(new app.window.Event('hashchange'));

    await waitFor(app, '#post-view .post-full');
    assert.equal($(app.document, '#feed-view').hidden, true);
    assert.equal($(app.document, '#post-view').hidden, false);
    assert.ok($(app.document, '#post-view .post-full__title').textContent.length > 0);
  } finally {
    app.close();
  }
});

test('комментарии загружаются и добавляются без перезагрузки', async () => {
  const app = await boot();
  try {
    await loginAndGo(app, '#/post/p_none');
    await waitFor(app, '#post-view .state');
  } finally {
    app.close();
  }

  const app2 = await boot();
  try {
    submitLogin(app2, 'Артём');
    await waitFor(app2, '#feed .post');

    // открываем первый пост через «Открыть»
    const href = $(app2.document, '#feed .post .post__open').getAttribute('href');
    app2.window.location.hash = href;
    app2.window.dispatchEvent(new app2.window.Event('hashchange'));
    await waitFor(app2, '#comments-block #comment-input');

    const before = app2.document.querySelectorAll('#comments-block .comment').length;

    const input = $(app2.document, '#comment-input');
    input.value = 'Комментарий из теста';
    $(app2.document, '#comments-block form').dispatchEvent(new app2.window.Event('submit'));

    await waitFor(app2, '#comments-block .comment');
    await tick(app2.window, 400);

    const after = app2.document.querySelectorAll('#comments-block .comment').length;
    assert.equal(after, before + 1);
    const texts = [...app2.document.querySelectorAll('#comments-block .comment__body')].map(
      (node) => node.textContent,
    );
    assert.ok(texts.includes('Комментарий из теста'));
  } finally {
    app2.close();
  }
});

test('пустой комментарий показывает ошибку и не отправляется', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    const href = $(app.document, '#feed .post .post__open').getAttribute('href');
    app.window.location.hash = href;
    app.window.dispatchEvent(new app.window.Event('hashchange'));
    await waitFor(app, '#comments-block #comment-input');

    const before = app.document.querySelectorAll('#comments-block .comment').length;
    $(app.document, '#comment-input').value = '   ';
    $(app.document, '#comments-block form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 500);

    const error = app.document.querySelector('#comments-block .field__error');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /Напишите комментарий/);
    assert.equal(app.document.querySelectorAll('#comments-block .comment').length, before);
  } finally {
    app.close();
  }
});

test('лайк переключается и счётчик обновляется', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    const button = app.document.querySelector('#feed .post .action[aria-pressed]');
    assert.ok(button, 'кнопка лайка есть');
    const before = Number(button.textContent.trim());

    button.dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 500);

    const target = app.document.querySelector('#feed .post .action[aria-pressed]');
    assert.equal(target.getAttribute('aria-pressed'), 'true');
    assert.equal(Number(target.textContent.trim()), before + 1);
  } finally {
    app.close();
  }
});

test('экран сообществ: создание сообщества добавляет карточку', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    app.window.location.hash = '#/communities';
    app.window.dispatchEvent(new app.window.Event('hashchange'));
    await waitFor(app, '#communities-view #community-form');
    await waitFor(app, '#communities-list .community');

    const before = app.document.querySelectorAll('#communities-list .community').length;

    $(app.document, '#community-name').value = 'Новое сообщество';
    $(app.document, '#community-description').value = 'Описание из теста';
    $(app.document, '#community-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 600);

    const cards = app.document.querySelectorAll('#communities-list .community');
    assert.equal(cards.length, before + 1);
    assert.match(cards[0].textContent, /Новое сообщество/);
    assert.equal($(app.document, '#community-name').value, '', 'поле очищено');
  } finally {
    app.close();
  }
});

test('сообщество без названия не создаётся', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    app.window.location.hash = '#/communities';
    app.window.dispatchEvent(new app.window.Event('hashchange'));
    await waitFor(app, '#communities-list .community');

    const before = app.document.querySelectorAll('#communities-list .community').length;
    $(app.document, '#community-form').dispatchEvent(new app.window.Event('submit'));
    await tick(app.window, 500);

    const error = $(app.document, '#community-error');
    assert.equal(error.hidden, false);
    assert.equal(app.document.querySelectorAll('#communities-list .community').length, before);
  } finally {
    app.close();
  }
});

test('повторный клик по лайку не создаёт дублей карточек', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём');
    await waitFor(app, '#feed .post');

    const before = app.document.querySelectorAll('#feed .post').length;
    const button = app.document.querySelector('#feed .post .action[aria-pressed]');
    button.dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 400);
    button.dispatchEvent(new app.window.Event('click'));
    await tick(app.window, 400);

    assert.equal(app.document.querySelectorAll('#feed .post').length, before);
  } finally {
    app.close();
  }
});


/* ------------------------------------------------------------------ */
/* Регистрация и пароль                                               */
/* ------------------------------------------------------------------ */

test('вкладка «Регистрация» переключает форму', async () => {
  const app = await boot();
  try {
    assert.equal($(app.document, '#login-submit').textContent, 'Войти');
    $(app.document, '#tab-register').dispatchEvent(new app.window.Event('click'));
    assert.equal($(app.document, '#login-submit').textContent, 'Зарегистрироваться');
    assert.equal($(app.document, '#tab-register').getAttribute('aria-selected'), 'true');
    assert.equal(
      $(app.document, '#login-password').getAttribute('autocomplete'),
      'new-password',
    );
  } finally {
    app.close();
  }
});

test('регистрация создаёт аккаунт и пускает на форум', async () => {
  const app = await boot();
  try {
    $(app.document, '#tab-register').dispatchEvent(new app.window.Event('click'));
    submitLogin(app, 'НовыйЮзер', 'пароль12345');
    await waitFor(app, '#feed .post');

    assert.equal($(app.document, '#forum-view').hidden, false);
    assert.equal($(app.document, '#user-name').textContent, 'НовыйЮзер');
  } finally {
    app.close();
  }
});

test('неверный пароль не пускает и показывает ошибку', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём', 'неверныйпароль');
    await tick(app.window, 600);

    const error = $(app.document, '#login-error');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /Неверный никнейм или пароль/);
    assert.equal($(app.document, '#forum-view').hidden, true);
  } finally {
    app.close();
  }
});

test('короткий пароль не отправляется на сервер', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём', '123');
    await tick(app.window, 400);

    const error = $(app.document, '#login-error');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /от 8 до 128/);
    assert.equal($(app.document, '#forum-view').hidden, true);
  } finally {
    app.close();
  }
});

test('повторная регистрация занятого никнейма — понятная ошибка', async () => {
  const app = await boot();
  try {
    $(app.document, '#tab-register').dispatchEvent(new app.window.Event('click'));
    submitLogin(app, 'Артём', 'пароль12345');
    await tick(app.window, 700);

    const error = $(app.document, '#login-error');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /уже занят/);
  } finally {
    app.close();
  }
});

test('пароль не попадает в localStorage', async () => {
  const app = await boot();
  try {
    submitLogin(app, 'Артём', PASSWORD);
    await waitFor(app, '#feed .post');

    const dump = JSON.stringify(app.window.localStorage);
    assert.equal(dump.includes(PASSWORD), false, 'пароль в открытом виде найден в localStorage');
    const users = Object.keys(app.window.localStorage)
      .filter((key) => key === 'byteforge:db')
      .map((key) => JSON.parse(app.window.localStorage.getItem(key)).users)
      .flat();
    for (const user of users) {
      assert.equal('password' in user, false, `у ${user.username} есть поле password`);
      assert.equal(typeof user.passwordHash, 'string', 'пароль должен храниться хешем');
    }
    const session = JSON.parse(app.window.localStorage.getItem('byteforge:session'));
    assert.equal(session.user.username, 'Артём');
    assert.equal('password' in session.user, false);
  } finally {
    app.close();
  }
});
