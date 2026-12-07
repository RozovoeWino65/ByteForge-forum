/**
 * Данные Kanban-доски проекта ByteForge.
 *
 * Файл работает и как обычный <script> в браузере (window.BOARD_DATA),
 * и как модуль в Node (module.exports) — им пользуется tools/make-standalone.js.
 *
 * Задача: { id, title, desc, owner, tags, size, column }
 *   owner  — 'artem' | 'bogdan' | 'both'
 *   column — 'backlog' | 'ready' | 'progress' | 'review' | 'done'
 */
(function (root) {
  const PROJECT = {
    name: 'ByteForge',
    subtitle: 'Онлайн-форум · учебный проект по УПП',
    sprint: 'MVP',
    repo: 'https://github.com/BPSAY/ByteForge',
  };

  const OWNERS = {
    artem: { name: 'Артём', role: 'Frontend, QA', short: 'А' },
    bogdan: { name: 'Богдан', role: 'Team Lead, Backend, БД', short: 'Б' },
    both: { name: 'Оба', role: 'совместно', short: 'АБ' },
  };

  const COLUMNS = [
    { id: 'backlog', title: 'Бэклог', hint: 'не начато' },
    { id: 'ready', title: 'Готово к работе', hint: 'есть критерии' },
    { id: 'progress', title: 'В работе', hint: 'WIP ≤ 2' },
    { id: 'review', title: 'На проверке', hint: 'PR / тесты' },
    { id: 'done', title: 'Готово', hint: 'смержено в main' },
  ];

  /** Лимиты незавершённой работы: подсвечиваются, если превышены. */
  const WIP_LIMIT = { progress: 2, review: 3 };

  const TASKS = [
    /* ---------- Готово ---------- */
    { id: 'F-01', title: 'Прототип экранов', desc: 'Вход, главная, форма поста.', owner: 'artem', tags: ['frontend', 'дизайн'], size: 'S', column: 'done' },
    { id: 'F-02', title: 'Вход по никнейму', desc: 'Валидация 2–24 символа, сессия живёт после F5.', owner: 'artem', tags: ['frontend'], size: 'M', column: 'done' },
    { id: 'F-03', title: 'Лента постов', desc: 'Новые сверху, фильтр и счётчики по категориям.', owner: 'artem', tags: ['frontend'], size: 'M', column: 'done' },
    { id: 'F-04', title: 'Форма создания поста', desc: 'Категория, валидация, счётчик символов.', owner: 'artem', tags: ['frontend'], size: 'M', column: 'done' },
    { id: 'F-05', title: 'Слой API: mock / REST', desc: 'Один интерфейс, переключение строкой в config.js.', owner: 'artem', tags: ['frontend', 'архитектура'], size: 'M', column: 'done' },
    { id: 'F-06', title: 'Контракт API', desc: '5 эндпоинтов, форматы, коды ошибок.', owner: 'artem', tags: ['docs', 'интеграция'], size: 'S', column: 'done' },
    { id: 'F-07', title: 'Тесты фронта', desc: '27 проверок: данные, время, UI, XSS.', owner: 'artem', tags: ['qa'], size: 'M', column: 'done' },
    { id: 'F-08', title: 'Профиль и удаление', desc: 'Свои посты удаляются, чужие — нет.', owner: 'artem', tags: ['frontend'], size: 'S', column: 'done' },
    { id: 'F-09', title: 'Адаптив и темы', desc: 'Мобильная вёрстка, светлая/тёмная тема.', owner: 'artem', tags: ['frontend', 'css'], size: 'S', column: 'done' },
    { id: 'B-01', title: 'Схема БД', desc: 'users, categories, posts, sessions + категории.', owner: 'bogdan', tags: ['backend', 'бд'], size: 'M', column: 'done' },
    { id: 'B-02', title: 'HTTP API на Java', desc: 'Маршруты, Gson, CORS для localhost:4173.', owner: 'bogdan', tags: ['backend'], size: 'L', column: 'done' },
    { id: 'B-03', title: 'Сессии по токену', desc: 'Токен в ответе, в БД — SHA-256.', owner: 'bogdan', tags: ['backend', 'безопасность'], size: 'M', column: 'done' },
    { id: 'B-04', title: 'Права на удаление', desc: 'DELETE только при author_id = текущий.', owner: 'bogdan', tags: ['backend'], size: 'S', column: 'done' },
    { id: 'B-05', title: 'JUnit-тесты API', desc: '401/403, подмена автора, preflight, рестарт.', owner: 'bogdan', tags: ['backend', 'qa'], size: 'M', column: 'done' },

    /* ---------- На проверке ---------- */
    { id: 'I-01', title: 'Сквозной прогон на API', desc: 'Пост виден из другого браузера, чужой не удалить, данные живут после рестарта.', owner: 'artem', tags: ['qa', 'интеграция'], size: 'S', column: 'review' },

    /* ---------- В работе ---------- */
    { id: 'I-02', title: 'Фронт на режим rest', desc: 'API_MODE: mock → rest, сбросить старую mock-сессию.', owner: 'artem', tags: ['frontend', 'интеграция'], size: 'XS', column: 'progress' },

    /* ---------- Готово к работе ---------- */
    { id: 'I-03', title: 'Запуск в две команды', desc: 'Собрать JAR и описать сборку в README.', owner: 'bogdan', tags: ['docs', 'сборка'], size: 'XS', column: 'ready' },
    { id: 'Q-01', title: 'Комментарии к постам', desc: 'Сначала контракт API, потом UI.', owner: 'both', tags: ['фича'], size: 'L', column: 'ready' },

    /* ---------- Бэклог ---------- */
    { id: 'Q-02', title: 'Реакции (лайки)', desc: 'Одна реакция на пользователя на пост.', owner: 'both', tags: ['фича'], size: 'M', column: 'backlog' },
    { id: 'Q-03', title: 'Пагинация ленты', desc: 'Подгрузка при скролле, limit/offset в API.', owner: 'both', tags: ['фича'], size: 'M', column: 'backlog' },
    { id: 'Q-04', title: 'Поиск по постам', desc: 'Нужен индекс на стороне БД.', owner: 'both', tags: ['фича', 'бд'], size: 'L', column: 'backlog' },
    { id: 'Q-05', title: 'Пароли и регистрация', desc: 'Только если потребует преподаватель.', owner: 'bogdan', tags: ['безопасность'], size: 'L', column: 'backlog' },
  ];

  const DATA = { PROJECT, OWNERS, COLUMNS, WIP_LIMIT, TASKS };

  if (typeof module !== 'undefined' && module.exports) module.exports = DATA;
  else root.BOARD_DATA = DATA;
})(typeof globalThis !== 'undefined' ? globalThis : this);
