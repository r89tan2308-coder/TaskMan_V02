import { expect } from '@playwright/test';
import { test } from './fixtures';

test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

test('a new user can start on the first screen and follow the XP hint to the shop', async ({ page }) => {
  await page.goto('/');
  const intro = page.getByRole('heading', { name: 'Что сделаешь сегодня?' });
  const quick = page.getByRole('textbox', { name: 'Быстрая задача' });
  await expect(intro).toBeVisible();
  await expect(quick).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/Задачи хранятся в этом браузере/)).toBeVisible();
  await quick.fill('Проверить список');
  await page.locator('.tm-quick-task').getByRole('button', { name: 'Добавить' }).tap();
  const task = page.getByRole('button', { name: 'Сделать: Проверить список' });
  await expect(task).toBeInViewport({ ratio: 1 });
  await expect(intro).toHaveCount(0);
  await page.reload();
  await expect(task).toBeVisible();
  await expect(intro).toHaveCount(0);
  await task.tap();
  await expect(page.getByText('Сейчас у тебя 5 XP').first()).toBeVisible();
  await page.getByRole('button', { name: 'Открыть магазин' }).tap();
  await expect(page.getByText('XP: 5', { exact: true })).toBeVisible();
  await expect(page.getByText(/Для одноразовой награды/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
