#!/usr/bin/env node
/**
 * Собирает автономный HTML-файл доски: данные и логика внутри одного файла,
 * без внешних запросов. Удобно приложить к отчёту или показать на защите.
 *
 * Запуск:  node tools/make-standalone.js [путь-на-выходе]
 * По умолчанию: docs/board-standalone.html
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const output = resolve(process.argv[2] ?? join(root, 'docs', 'board-standalone.html'));

const html = readFileSync(join(root, 'docs', 'board.html'), 'utf8');
const data = readFileSync(join(root, 'docs', 'board-data.js'), 'utf8');

const marked = '<script src="board-data.js"></script>';

if (!html.includes(marked)) {
  console.error('Не найден тег подключения board-data.js в docs/board.html');
  process.exit(1);
}

const standalone = html.replace(marked, () => `<script>\n${data}\n</script>`);

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, standalone, 'utf8');
console.log(`Готово: ${output} (${(standalone.length / 1024).toFixed(1)} КБ)`);
