import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const menu = (page: Page, title: string) => button(page, `Ещё действия: ${title}`);
const notice = (page: Page) => page.locator('.tm-task-action-notice');
const queue = (page: Page, name: string) => page.locator('.tm-queue-tab').filter({ hasText: name });

async function create(page: Page, title: string, expected = 'today', override?: string) {
  await button(page, '+ Задача').click();
  const editor = page.getByRole('dialog', { name: 'Новая задача' });
  const bucket = editor.getByLabel('Очередь', { exact: true });
  await expect(bucket).toHaveValue(expected);
  await editor.getByLabel('Название', { exact: true }).fill(title);
  if (override) await bucket.selectOption(override);
  await editor.getByRole('button', { name: 'Создать' }).click();
  await expect(editor).toHaveCount(0);
}

async function rename(page: Page, title: string, next: string) {
  await menu(page, title).click();
  await page.getByRole('menuitem', { name: 'Изменить' }).click();
  const editor = page.getByRole('dialog', { name: 'Редактировать задачу' });
  await editor.getByLabel('Название', { exact: true }).fill(next);
  await editor.getByRole('button', { name: 'Сохранить' }).click();
  await expect(menu(page, next)).toBeVisible();
}

async function undo(page: Page, message: string) {
  await expect(notice(page)).toContainText(message);
  await notice(page).getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect(notice(page)).toHaveCount(0);
}

test('new tasks follow the selected queue and offer a shortcut for an explicit override', async ({ page }) => {
  await page.goto('/');
  for (const [key, label] of Object.entries({ today: 'Сегодня', inbox: 'Входящие', next: 'Далее', backlog: 'Запас' })) {
    await queue(page, label).click();
    const title = `Проверить раздел ${label}`;
    await create(page, title, key);
    await expect(menu(page, title)).toBeVisible();
    await expect(notice(page).getByRole('button', { name: 'Открыть' })).toHaveCount(0);
  }
  await create(page, 'Другой список', 'backlog', 'inbox');
  await expect(queue(page, 'Запас')).toHaveAttribute('aria-pressed', 'true');
  await expect(notice(page)).toContainText('Входящие');
  await notice(page).getByRole('button', { name: 'Открыть' }).click();
  await expect(queue(page, 'Входящие')).toHaveAttribute('aria-pressed', 'true');
  await expect(menu(page, 'Другой список')).toBeVisible();
  await undo(page, 'Задача создана');
  await expect(menu(page, 'Другой список')).toHaveCount(0);
  await expect(menu(page, 'Проверить раздел Входящие')).toBeVisible();
});

test('undo restores only the latest rename, queue change or deletion and survives reload', async ({ page }) => {
  await page.goto('/');
  const title = 'Первая правка';
  await create(page, 'Новая карточка');
  await rename(page, 'Новая карточка', title);
  await rename(page, title, 'Вторая правка');
  await undo(page, 'Задача изменена');
  await expect(menu(page, title)).toBeVisible();

  await menu(page, title).click();
  await page.getByRole('menuitem', { name: 'Перенести' }).click();
  await button(page, 'Во Входящие').click();
  await expect(menu(page, title)).toHaveCount(0);
  await undo(page, 'Задача перенесена');
  await expect(menu(page, title)).toBeVisible();

  await menu(page, title).click();
  await page.getByRole('menuitem', { name: 'Удалить' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
  await expect(menu(page, title)).toHaveCount(0);
  await undo(page, 'Задача удалена');
  await expect(menu(page, title)).toBeVisible();
  await page.reload();
  await expect(menu(page, title)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test('undo does not replace a more recent edit in another tab', async ({ page, context }) => {
  await page.goto('/');
  await create(page, 'План');
  await rename(page, 'План', 'Правка здесь');
  const other = await context.newPage();
  await other.goto('/');
  await rename(other, 'Правка здесь', 'Последняя правка');
  await page.bringToFront();
  await undo(page, 'Задача изменена');
  const alert = page.getByRole('dialog').filter({ hasText: 'Отмена невозможна' });
  await expect(alert).toBeVisible();
  await alert.getByRole('button').click();
  await expect(menu(page, 'Последняя правка')).toBeVisible();
  await page.reload();
  await expect(menu(page, 'Последняя правка')).toBeVisible();
});

test('undo on the completion notice restores the exact task on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  const title = 'Завершить и вернуть';
  await create(page, title);
  await button(page, `Сделать: ${title}`).click();
  await undo(page, `Сделано: ${title}`);
  await expect(menu(page, title)).toBeVisible();
  await page.reload();
  await expect(menu(page, title)).toBeVisible();
});

test('an expired undo does not remove the saved task', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await create(page, 'Сохранённая задача');
  await expect(notice(page)).toContainText('Задача создана');
  await page.clock.fastForward(9000);
  await expect(notice(page)).toHaveCount(0);
  await expect(menu(page, 'Сохранённая задача')).toBeVisible();
});
