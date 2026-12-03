import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const storageKey = 'my-tasks:v1';
const root = fileURLToPath(new URL('../', import.meta.url));
const chromeDirectories = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA];
const chromePath = process.env.CHROME_PATH || [
  ...chromeDirectories.filter(Boolean).map(dir => join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(existsSync);

let server;
let browser;
let baseURL;
const contextOptions = { locale: 'en-US', timezoneId: 'America/Los_Angeles', viewport: { width: 1440, height: 900 } };

before(async () => {
  assert.ok(chromePath && existsSync(chromePath), 'Установите Chrome или задайте CHROME_PATH до исполняемого файла');
  server = await createServer({ root, server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  baseURL = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ executablePath: chromePath });
});

after(async () => {
  try { await browser?.close(); } finally { await server?.close(); }
});

function monitor(page) {
  const errors = [];
  page.setDefaultTimeout(4000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}

async function withPage(t, options = {}) {
  const context = await browser.newContext({ ...contextOptions, ...options, baseURL });
  const page = await context.newPage();
  const errors = monitor(page);
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], 'Ошибки браузера');
  });
  await page.goto('/');
  return page;
}

const button = (owner, name) => owner.getByRole('button', { name, exact: true });
const newButton = page => page.getByRole('button', { name: /Новая задача/ }).first();
const dialog = page => page.getByRole('dialog');
const title = page => dialog(page).getByLabel(/Название/);
const description = page => dialog(page).getByLabel(/Описание/);
const due = page => dialog(page).getByLabel(/Срок/);
const search = page => page.getByRole('searchbox', { name: 'Поиск', exact: true }).or(page.getByRole('textbox', { name: 'Поиск', exact: true }));
const filter = (page, name) => button(page.getByRole('group', { name: 'Фильтр по статусу' }), name);
const cards = page => page.getByRole('article');
const card = (page, name) => cards(page).filter({ has: page.getByRole('heading', { name, exact: true }) });
const headings = page => cards(page).getByRole('heading').allTextContents();
const stats = (page, total, done) => page.getByText(`Всего: ${total} · Выполнено: ${done}`, { exact: true }).waitFor();
const noMatches = page => page.getByRole('heading', { name: 'Ничего не найдено' }).waitFor();
const empty = page => page.getByRole('heading', { name: 'Задач пока нет' }).waitFor();
const closeDialog = page => dialog(page).waitFor({ state: 'hidden' });

async function focused(locator) {
  const element = await locator.elementHandle();
  try {
    await locator.page().waitForFunction(el => el === document.activeElement, element, { timeout: 4000 });
  } finally { await element.dispose(); }
}

async function add(page, name, details = '', date = '') {
  await newButton(page).click();
  await title(page).fill(name);
  if (details) await description(page).fill(details);
  if (date) await due(page).fill(date);
  await button(dialog(page), 'Сохранить').click();
  await closeDialog(page);
}

async function select(page, name) {
  const control = filter(page, name);
  await control.click();
  assert.equal(await control.getAttribute('aria-pressed'), 'true');
}

async function confirmRemove(page, owner) {
  await button(owner, 'Удалить').click();
  await button(dialog(page), 'Удалить').click();
  await closeDialog(page);
}

test('первый запуск и проверка границ формы без потери введённого текста', async t => {
  const page = await withPage(t);
  await empty(page);
  await stats(page, 0, 0);
  assert.equal(await search(page).count(), 0);
  assert.equal(await page.getByRole('group', { name: 'Фильтр по статусу' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /Новая задача/ }).count(), 2);
  const initialStorage = await page.evaluate(key => localStorage.getItem(key), storageKey);
  await page.getByRole('button', { name: /Новая задача/ }).last().click();
  await focused(title(page));

  const save = button(dialog(page), 'Сохранить');
  const missing = dialog(page).getByText('Введите название задачи', { exact: true });
  for (const invalid of ['', '   ']) {
    await title(page).fill(invalid);
    await save.click();
    await missing.waitFor();
    await focused(title(page));
    assert.equal(await title(page).inputValue(), invalid);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), initialStorage);
  }

  const name = 'я'.repeat(100);
  const details = ['А'.repeat(250), 'б'.repeat(249)].join('\n');
  await title(page).fill(` ${name}я `);
  await description(page).fill(` ${details}б `);
  await save.click();
  const titleError = dialog(page).getByText('Название должно быть не длиннее 100 символов', { exact: true });
  const descriptionError = dialog(page).getByText('Описание должно быть не длиннее 500 символов', { exact: true });
  await titleError.waitFor();
  await descriptionError.waitFor();
  assert.equal(await missing.count(), 0);
  await focused(title(page));
  for (const [input, error] of [[title(page), titleError], [description(page), descriptionError]]) {
    const errorId = await error.getAttribute('id');
    assert.ok(errorId && (await input.getAttribute('aria-describedby'))?.split(/\s+/).includes(errorId));
  }
  assert.equal(await title(page).inputValue(), ` ${name}я `);
  assert.equal(await description(page).inputValue(), ` ${details}б `);

  await title(page).fill(` ${name} `);
  await save.click();
  await focused(description(page));
  assert.equal(await titleError.count(), 0);
  await descriptionError.waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), initialStorage);

  await description(page).fill(` ${details} `);
  await due(page).fill('2000-01-01');
  await save.click();
  await closeDialog(page);
  await stats(page, 1, 0);
  assert.deepEqual(await headings(page), [name]);
  assert.equal(await card(page, name).getByText(/Срок: 01\.01\.2000/).count(), 1);
  assert.ok((await card(page, name).textContent()).includes(details));
  await focused(newButton(page));
});

test('Chrome: частично введённый срок не сохраняется как пустой', async t => {
  const page = await withPage(t);
  await newButton(page).click();
  await title(page).fill('Проверить срок');
  await description(page).focus();
  await page.keyboard.press('Tab');
  await focused(due(page));
  await page.keyboard.press('ArrowUp');
  assert.equal(await due(page).evaluate(el => el.validity.badInput), true, 'Chrome должен сохранить незаполненные сегменты даты');
  await button(dialog(page), 'Сохранить').click();
  await dialog(page).getByText('Укажите корректную дату или очистите поле', { exact: true }).waitFor();
  await focused(due(page));
  await due(page).fill('2000-02-29');
  await button(dialog(page), 'Сохранить').click();
  await closeDialog(page);
  assert.equal(await card(page, 'Проверить срок').getByText(/Срок: 29\.02\.2000/).count(), 1);
});

test('поиск пересекается со статусом; создание сбрасывает фильтры, отмена — нет', async t => {
  const page = await withPage(t);
  await add(page, 'Первая', 'КЛЮЧ только в описании');
  await add(page, 'Вторая', 'ключ тоже здесь');
  await add(page, 'Третья');
  await button(card(page, 'Вторая'), 'Завершить').click();
  await button(card(page, 'Третья'), 'Завершить').click();
  assert.deepEqual(await headings(page), ['Третья', 'Вторая', 'Первая']);
  await stats(page, 3, 2);
  await search(page).fill('  кЛюЧ  ');
  assert.deepEqual(await headings(page), ['Вторая', 'Первая']);
  await select(page, 'Выполненные');
  assert.deepEqual(await headings(page), ['Вторая']);
  await stats(page, 3, 2);

  await newButton(page).click();
  await title(page).fill('Черновик');
  await button(dialog(page), 'Отмена').click();
  await closeDialog(page);
  assert.equal(await search(page).inputValue(), '  кЛюЧ  ');
  assert.equal(await filter(page, 'Выполненные').getAttribute('aria-pressed'), 'true');
  await newButton(page).click();
  assert.equal(await title(page).inputValue(), '');
  await title(page).fill('<Новая>');
  await description(page).fill('<tag>\nОбычный текст');
  await button(dialog(page), 'Сохранить').click();
  await closeDialog(page);
  assert.equal(await search(page).inputValue(), '');
  assert.equal(await filter(page, 'Все').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await headings(page), ['<Новая>', 'Третья', 'Вторая', 'Первая']);
  assert.ok((await card(page, '<Новая>').textContent()).includes('<tag>\nОбычный текст'));
  assert.equal(await card(page, '<Новая>').locator('tag').count(), 0);
  await stats(page, 4, 2);

  await search(page).fill('   ');
  assert.equal(await cards(page).count(), 4);
  await search(page).fill('ничего подходящего');
  await noMatches(page);
  assert.equal(await cards(page).count(), 0);
  await button(page, 'Сбросить фильтры').click();
  assert.equal(await search(page).inputValue(), '');
  assert.equal(await cards(page).count(), 4);
});

test('редактирование, смена статуса и удаление по ID не сбрасывают выдачу', async t => {
  const page = await withPage(t);
  await add(page, 'Повтор', 'Старая запись');
  await add(page, 'Повтор', 'Выбранная запись', '1999-12-31');
  const chosen = card(page, 'Повтор').filter({ hasText: 'Выбранная запись' });
  await button(chosen, 'Завершить').click();
  const initialDateText = (await chosen.textContent()).match(/Создана: \d\d\.\d\d\.\d{4}/)?.[0];
  assert.ok(initialDateText);
  await select(page, 'Выполненные');
  await search(page).fill('выбранная');
  await button(chosen, 'Изменить').click();
  await dialog(page).getByRole('heading', { name: 'Изменить задачу' }).waitFor();
  assert.equal(await title(page).inputValue(), 'Повтор');
  assert.equal(await description(page).inputValue(), 'Выбранная запись');
  assert.equal(await due(page).inputValue(), '1999-12-31');
  await title(page).fill('Исправленная');
  await description(page).fill('');
  await due(page).fill('');
  await button(dialog(page), 'Сохранить').click();
  await closeDialog(page);
  await noMatches(page);
  await focused(newButton(page));
  assert.equal(await search(page).inputValue(), 'выбранная');
  assert.equal(await filter(page, 'Выполненные').getAttribute('aria-pressed'), 'true');

  await button(page, 'Сбросить фильтры').click();
  assert.deepEqual(await headings(page), ['Исправленная', 'Повтор']);
  const edited = card(page, 'Исправленная');
  assert.ok((await edited.textContent()).includes(initialDateText));
  assert.doesNotMatch(await edited.textContent(), /Срок:|Выбранная запись/);
  await select(page, 'Выполненные');
  await button(edited, 'Вернуть в работу').click();
  await noMatches(page);
  await stats(page, 2, 0);
  await select(page, 'В работе');
  await button(edited, 'Завершить').click();
  assert.deepEqual(await headings(page), ['Повтор']);
  await stats(page, 2, 1);
  await add(page, 'Повтор', 'Ещё одна запись');
  await search(page).fill('ещё одна');
  const duplicate = card(page, 'Повтор').filter({ hasText: 'Ещё одна запись' });
  await button(duplicate, 'Удалить').click();
  assert.equal(await dialog(page).getByText('Повтор', { exact: true }).count(), 1);
  await focused(button(dialog(page), 'Отмена'));
  await button(dialog(page), 'Отмена').click();
  await closeDialog(page);
  await focused(button(duplicate, 'Удалить'));
  await confirmRemove(page, duplicate);
  await noMatches(page);
  await focused(newButton(page));
  assert.equal(await search(page).inputValue(), 'ещё одна');
  await stats(page, 2, 1);
  await button(page, 'Сбросить фильтры').click();
  assert.equal(await card(page, 'Повтор').getByText('Старая запись').count(), 1);
  await confirmRemove(page, card(page, 'Повтор'));
  await confirmRemove(page, edited);
  await empty(page);
  await stats(page, 0, 0);
  assert.equal(await search(page).count(), 0);
});

test('сохранённые задачи переживают перезагрузки страницы и перезапуск Chrome в том же профиле', async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), 'my-tasks-test-'));
  let context;
  const errors = [];
  async function openProfile() {
    context = await chromium.launchPersistentContext(userDataDir, { ...contextOptions, executablePath: chromePath });
    const page = context.pages()[0];
    const pageErrors = monitor(page);
    errors.push(pageErrors);
    await page.goto(baseURL);
    return page;
  }
  try {
    let page = await openProfile();
    await page.clock.setFixedTime(new Date('2026-12-04T02:00:00Z'));
    await add(page, 'Первая', 'Несколько\nстрок', '2026-12-05');
    await add(page, 'Вторая');
    assert.ok(await page.evaluate(key => localStorage.getItem(key), storageKey));
    await page.reload();
    assert.deepEqual(await headings(page), ['Вторая', 'Первая']);
    const created = (await card(page, 'Первая').textContent()).match(/Создана: \d\d\.\d\d\.\d{4}/)?.[0];
    assert.equal(created, 'Создана: 03.12.2026');
    await button(card(page, 'Первая'), 'Изменить').click();
    await title(page).fill('Исправленная');
    await button(dialog(page), 'Сохранить').click();
    await closeDialog(page);
    await page.reload();
    assert.deepEqual(await headings(page), ['Вторая', 'Исправленная']);
    await button(card(page, 'Исправленная'), 'Завершить').click();
    await page.reload();
    await stats(page, 2, 1);
    await confirmRemove(page, card(page, 'Вторая'));
    await page.reload();
    assert.deepEqual(await headings(page), ['Исправленная']);
    await select(page, 'В работе');
    await search(page).fill('черновик');
    await newButton(page).click();
    await title(page).fill('Черновик');
    await context.close();
    context = undefined;

    page = await openProfile();
    assert.equal(await dialog(page).count(), 0);
    assert.equal(await search(page).inputValue(), '');
    assert.equal(await filter(page, 'Все').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await headings(page), ['Исправленная']);
    const restored = card(page, 'Исправленная');
    const text = await restored.textContent();
    for (const part of ['Несколько\nстрок', 'Срок: 05.12.2026', created, 'Выполнена']) assert.ok(text.includes(part), part);
    await stats(page, 1, 1);
  } finally {
    try { await context?.close(); } finally { await rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  }
  assert.deepEqual(errors.flat(), [], 'Ошибки браузера');
});

test('клавиатура, изоляция фона и возврат фокуса', async t => {
  const page = await withPage(t);
  const top = newButton(page);
  await top.focus();
  await page.keyboard.press('Space');
  await focused(title(page));
  const save = button(dialog(page), 'Сохранить');
  const cancel = button(dialog(page), 'Отмена');
  await page.keyboard.press('Shift+Tab');
  await focused(save);
  await page.keyboard.press('Tab');
  await focused(title(page));
  await page.mouse.click(2, 2);
  assert.equal(await dialog(page).isVisible(), true);
  await title(page).fill('Несохранённое');
  await page.keyboard.press('Escape');
  await closeDialog(page);
  await focused(top);
  await page.keyboard.press('Enter');
  await focused(title(page));
  assert.equal(await title(page).inputValue(), '');
  await page.keyboard.type('Keyboard');
  await page.keyboard.press('Tab');
  await focused(description(page));
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  assert.equal(await description(page).inputValue(), 'first\nsecond');
  await save.focus();
  await page.keyboard.press('Enter');
  await closeDialog(page);
  await focused(top);
  const edit = button(card(page, 'Keyboard'), 'Изменить');
  await edit.focus();
  await page.keyboard.press('Enter');
  await focused(title(page));
  await title(page).fill('Изменённый черновик');
  await cancel.focus();
  await page.keyboard.press('Space');
  await closeDialog(page);
  await focused(edit);
  assert.deepEqual(await headings(page), ['Keyboard']);
  const remove = button(card(page, 'Keyboard'), 'Удалить');
  await remove.focus();
  await page.keyboard.press('Enter');
  await focused(cancel);
  await page.keyboard.press('Escape');
  await closeDialog(page);
  await focused(remove);
});

for (const width of [360, 768, 1440]) {
  test(`без горизонтального переполнения при ${width} px: состояния, длинный текст и окна`, async t => {
    const page = await withPage(t, { viewport: { width, height: width === 360 ? 420 : 900 } });
    async function fits(owner = page.locator('body')) {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await owner.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1;
      }), true, `Содержимое должно помещаться при ${width} px`);
    }
    await empty(page);
    await fits();
    await newButton(page).click();
    await fits(dialog(page));
    const name = 'Д'.repeat(100);
    await title(page).fill(name);
    await description(page).fill('д'.repeat(500));
    await button(dialog(page), 'Сохранить').click();
    await closeDialog(page);
    await fits(card(page, name));
    await search(page).fill('другая задача');
    await noMatches(page);
    await fits();
    await button(page, 'Сбросить фильтры').click();
    await button(card(page, name), 'Изменить').click();
    await fits(dialog(page));
    await button(dialog(page), 'Отмена').click();
    await closeDialog(page);
    await button(card(page, name), 'Удалить').click();
    await fits(dialog(page));
    await button(dialog(page), 'Удалить').click();
    await closeDialog(page);
    await empty(page);
    await fits();
  });
}
