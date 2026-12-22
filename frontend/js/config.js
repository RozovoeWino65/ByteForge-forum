/**
 * Настройки фронтенда.
 *
 * Режим API можно переопределить без правки файла:
 *   ?api=mock  — демо на localStorage (полезно без запущенного бэкенда)
 *   ?api=rest  — принудительно реальный сервер
 *   ?apiBase=http://127.0.0.1:3000/api — другой адрес API
 *
 * Выбор запоминается в localStorage, поэтому после перезагрузки сохраняется.
 */

const params = new URLSearchParams(globalThis.location?.search ?? '');

function readOverride() {
  const fromUrl = params.get('api');
  if (fromUrl === 'mock' || fromUrl === 'rest') return fromUrl;
  try {
    const saved = globalThis.localStorage?.getItem('byteforge:apiMode');
    return saved === 'mock' || saved === 'rest' ? saved : null;
  } catch {
    return null;
  }
}

const override = readOverride();

/**
 * Темы оформления (акцентный цвет). Структура монохромная, меняется только акцент.
 * theme === null — «Графит», текущий монохромный вид (чёрный акцент).
 */
export const THEMES = [
  { id: null, label: 'Графит' },
  { id: 'teal', label: 'Бирюза' },
  { id: 'orange', label: 'Оранжевый' },
  { id: 'burgundy', label: 'Бургунди' },
  { id: 'magenta', label: 'Маджента' },
];

const THEME_KEY = 'byteforge:theme';

/** Выбранная тема: ?theme=… → localStorage → «Графит» (null). */
export function readTheme() {
  const fromUrl = params.get('theme');
  const valid = (value) => value === 'graphite' || THEMES.some((t) => t.id === value);
  if (fromUrl && valid(fromUrl)) return fromUrl === 'graphite' ? null : fromUrl;
  try {
    const saved = globalThis.localStorage?.getItem(THEME_KEY);
    if (saved && valid(saved)) return saved === 'graphite' ? null : saved;
  } catch {
    /* приватный режим — без сохранения */
  }
  return null;
}

export function rememberTheme(id) {
  try {
    globalThis.localStorage?.setItem(THEME_KEY, id ?? 'graphite');
  } catch {
    /* приватный режим браузера — не критично */
  }
}

export const CONFIG = {
  /**
   * 'rest' — работаем с бэкендом (по умолчанию),
   * 'mock' — данные в localStorage, сервер не нужен.
   */
  API_MODE: override ?? 'rest',

  /**
   * База REST API.
   * - Статический сервер разработки на 4173 (`npm start`) → бэкенд на :3000,
   *   как раньше (CORS в `Api.java` разрешён для 4173).
   * - Любой другой источник (например Docker/nginx на :8080) → same-origin
   *   `/api`, nginx проксирует `/api/*` на бэкенд.
   * Переопределение без правки файла: ?apiBase=http://…
   */
  API_BASE_URL:
    params.get('apiBase') ??
    (globalThis.location?.port === '4173' ? 'http://localhost:3000/api' : '/api'),

  /**
   * Расширения (комментарии, лайки, сообщества) реализованы на бэкенде,
   * поэтому включены по умолчанию. Флаг остаётся, чтобы можно было
   * отключить разделы, если сервер откатится на старую версию API.
   */
  EXTENSIONS: true,

  /** Искусственная задержка мок-ответов, мс: чтобы работали лоадеры. */
  MOCK_DELAY: 180,
};

/** Сохраняет выбранный режим, чтобы он пережил перезагрузку страницы. */
export function rememberApiMode(mode) {
  try {
    globalThis.localStorage?.setItem('byteforge:apiMode', mode);
  } catch {
    /* приватный режим браузера — не критично */
  }
}