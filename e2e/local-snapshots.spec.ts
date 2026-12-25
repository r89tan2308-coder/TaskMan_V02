import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shots = (page: Page) => page.getByRole('region', { name: 'Локальные снимки' });

async function addTask(page: Page, title: string) {
  await button(page, '+ Задача').click();
  const editor = page.getByRole('dialog', { name: 'Новая задача' });
  await editor.getByLabel('Название', { exact: true }).fill(title);
  await editor.getByRole('button', { name: 'Создать' }).click();
  await expect(button(page, `Ещё действия: ${title}`)).toBeVisible();
}

async function openTransfers(page: Page) {
  await page.locator('[data-nav-tab="settings"]').click();
  await button(page, 'Импорт / экспорт').click();
}

test('captures changes automatically, confirms restore and keeps the replaced version', async ({ page }) => {
  await page.goto('/');
  await addTask(page, 'Первая задача');
  await openTransfers(page);
  const list = shots(page);
  const automatic = list.getByRole('article').filter({ hasText: 'Автоматический' });
  await expect(automatic).toContainText('Задач 1', { timeout: 10_000 });
  await button(page, 'Создать снимок').click();
  await expect(list).toContainText('Последний снимок уже содержит эти данные.');
  await expect(list.getByRole('article')).toHaveCount(1);

  await page.locator('[data-nav-tab="today"]').click();
  await addTask(page, 'Вторая задача');
  await openTransfers(page);
  const restore = automatic.getByRole('button', { name: 'Восстановить снимок' });
  const prompt = page.getByRole('alertdialog');
  await restore.click();
  await prompt.getByRole('button', { name: 'Отмена' }).click();
  await expect(list.getByRole('article')).toHaveCount(1);
  await restore.click();
  await Promise.all([
    page.waitForEvent('load'),
    prompt.getByRole('button', { name: 'Восстановить снимок' }).click()
  ]);
  await button(page, 'Импорт / экспорт').click();
  const rollback = list.getByRole('article').filter({ hasText: 'До восстановления' });
  await expect(rollback).toContainText('Задач 2');
  await expect(automatic).toContainText('Задач 1');
  await page.locator('[data-nav-tab="today"]').click();
  await expect(button(page, 'Ещё действия: Первая задача')).toBeVisible();
  await expect(button(page, 'Ещё действия: Вторая задача')).toHaveCount(0);
});

test('only a successful full backup marks the export date, shared across tabs', async ({ page, context }) => {
  await page.goto('/');
  await addTask(page, 'Проверка экспорта');
  await openTransfers(page);
  await button(page, 'Создать снимок').click();
  await expect(shots(page).getByRole('article')).toHaveCount(1);
  const other = await context.newPage();
  await other.goto('/');
  await openTransfers(other);
  const never = other.getByText(/Резервная копия ещё не выгружалась/);
  await expect(never).toBeVisible();
  await Promise.all([page.waitForEvent('download'), button(page, 'Экспорт').click()]);
  await expect(never).toBeVisible();
  await page.evaluate(() => {
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      HTMLAnchorElement.prototype.click = original;
      throw new Error('Simulated download failure');
    };
  });
  await button(page, 'Скачать резервную копию').click();
  const error = page.getByRole('dialog').filter({ hasText: /Не удалось подготовить резервную копию/ });
  await error.getByRole('button').click();
  await expect(page.getByText(/Резервная копия ещё не выгружалась/)).toBeVisible();
  const [file] = await Promise.all([
    page.waitForEvent('download'), button(page, 'Скачать резервную копию').click()
  ]);
  const path = await file.path();
  if (!path) throw new Error('Missing full backup');
  const backup = JSON.parse(await readFile(path, 'utf8'));
  expect(Object.keys(backup).sort()).toEqual([
    'appMeta', 'dailyLogs', 'ledgerEvents', 'meta', 'projects', 'rewards', 'tasks'
  ]);
  expect(backup.appMeta).not.toHaveProperty('localSnapshots');
  expect(backup.appMeta).not.toHaveProperty('backupState');
  const exported = other.getByText(/Последний экспорт резервной копии/).locator('time');
  await expect(exported).toHaveAttribute('datetime', backup.meta.exportedAt);
  await other.reload();
  await expect(exported).toHaveAttribute('datetime', backup.meta.exportedAt);
});

test('a quota failure while saving the previous version prevents destructive restore', async ({ page }) => {
  await page.goto('/');
  await addTask(page, 'Исходная задача');
  await openTransfers(page);
  await button(page, 'Создать снимок').click();
  await expect(shots(page).getByRole('article')).toHaveCount(1);
  await page.locator('[data-nav-tab="today"]').click();
  await addTask(page, 'Сохранить при ошибке');
  await openTransfers(page);
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'localSnapshots') throw new DOMException('No storage', 'QuotaExceededError');
      return add.apply(this, args);
    };
  });
  await button(page, 'Восстановить снимок').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Восстановить снимок' }).click();
  await page.getByRole('dialog').filter({ hasText: 'Данные не заменены' }).getByRole('button').click();
  await expect(shots(page).getByRole('article')).toHaveCount(1);
  await page.reload();
  await page.locator('[data-nav-tab="today"]').click();
  await expect(button(page, 'Ещё действия: Исходная задача')).toBeVisible();
  await expect(button(page, 'Ещё действия: Сохранить при ошибке')).toBeVisible();
});
