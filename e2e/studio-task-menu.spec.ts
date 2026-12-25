import { expect } from '@playwright/test';
import { test } from './fixtures';
import { openStudio, tapStudioControl } from './studio';

test.use({
  hasTouch: true,
  viewport: { width: 390, height: 844 },
  timezoneId: 'Europe/Moscow',
  launchOptions: { args: ['--enable-unsafe-swiftshader'] }
});

test('Studio tools create a task and return to its minimized focus timer', async ({ page }) => {
  await page.goto('/');
  await openStudio(page);
  await tapStudioControl(page, page.locator('.tm-studio-filter-icon'));
  const tools = page.getByRole('region', { name: 'Фильтры задач' });
  const quick = tools.getByRole('textbox', { name: 'Быстрая задача' });
  await quick.fill('Разобрать эскизы');
  await quick.press('Enter');
  await expect(quick).toHaveValue('');
  await tools.getByRole('button', { name: 'Закрыть фильтры' }).tap();
  await tapStudioControl(page, page.locator('[data-studio-task-menu]').first());
  await page.getByRole('menuitem', { name: 'Режим фокуса' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Режим фокуса' });
  await expect(dialog.getByRole('heading')).toHaveText('Разобрать эскизы');
  await dialog.getByRole('button', { name: 'Начать' }).tap();
  await dialog.getByRole('button', { name: 'Свернуть' }).tap();
  await page.locator('.tm-focus-floating').tap();
  await expect(dialog.getByRole('button', { name: 'Пауза' })).toBeVisible();
});

test('a tap on the Studio task menu allows backdating a completion', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+03:00'));
  await page.goto('/');
  await page.getByRole('button', { name: '+ Задача', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая задача' });
  await editor.getByLabel('Название', { exact: true }).fill('Проба меню');
  await editor.getByLabel('Очередь', { exact: true }).selectOption('today');
  await editor.getByRole('button', { name: 'Создать' }).click();
  await expect(page.getByRole('button', { name: 'Ещё действия: Проба меню' })).toBeVisible();
  await openStudio(page);

  await tapStudioControl(page, page.locator('[data-studio-task-menu]').first());
  await page.getByRole('menuitem', { name: 'Записать на дату' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Записать на дату' });
  await dialog.getByLabel('Дата и время').fill('2026-12-10T12:15');
  await dialog.getByRole('button', { name: 'Записать', exact: true }).tap();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Обычный список · все действия' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Сделано ранее · 1' })).toBeVisible();
  await expect(page.getByText('Проба меню', { exact: true })).toBeVisible();
  await expect(page.getByText(/10 дек.*12:15/)).toBeVisible();
});
