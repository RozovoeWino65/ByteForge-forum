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

export const CONFIG = {
  /**
   * 'rest' — работаем с бэкендом (по умолчанию),
   * 'mock' — данные в localStorage, сервер не нужен.
   */
  API_MODE: override ?? 'rest',

  /** База REST API. В `Api.java` CORS разрешён только для порта 4173. */
  API_BASE_URL: params.get('apiBase') ?? 'http://localhost:3000/api',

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
