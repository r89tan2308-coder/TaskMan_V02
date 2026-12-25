import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

const phone = { width: 360, height: 740 };
test.use({ isMobile: true, hasTouch: true, viewport: phone });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openOffline(installer: Page) {
  const context = installer.context();
  await installer.goto('/');
  await expect(button(installer, '+ Задача')).toBeVisible();
  await installer.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated');
  // The first visit never opens other sections. Reopening must work without the
  // original JS context, a connection or an earlier visit to those routes.
  await context.setOffline(true);
  await installer.close();
  const page = await context.newPage();
  const response = await page.goto('/');
  expect(response?.fromServiceWorker()).toBe(true);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(button(page, '+ Задача')).toBeVisible();
  return page;
}

async function expectNoOverflow(page: Page) {
  const width = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth
  }));
  expect(width.viewport).toBe(phone.width);
  expect(width.content).toBeLessThanOrEqual(width.viewport);
}

test('touch editor saves and completes tasks across offline restarts on a small screen', async ({ page: installer }) => {
  const page = await openOffline(installer);
  const title = 'Проверить мобильную форму';
  const comment = 'Заполнено без подключения';
  const renamed = 'Завершить проверку';
  await button(page, '+ Задача').tap();
  const editor = page.getByRole('dialog', { name: 'Новая задача' });
  await editor.getByLabel('Название', { exact: true }).fill(title);
  // Reduce available height while the form is open, as with a software keyboard.
  await page.setViewportSize({ width: phone.width, height: 420 });
  await editor.getByRole('button', { name: /^Коммент/ }).tap();
  await editor.getByLabel('Комментарий', { exact: true }).fill(comment);
  const create = editor.getByRole('button', { name: 'Создать' });
  await expect(create).toBeInViewport({ ratio: 1 });
  await expectNoOverflow(page);
  await create.tap();
  await page.setViewportSize(phone);
  const menu = button(page, `Ещё действия: ${title}`);
  await expect(menu).toBeVisible();
  expect((await page.reload())?.fromServiceWorker()).toBe(true);

  await menu.tap();
  await page.getByRole('menuitem', { name: 'Изменить' }).tap();
  const edit = page.getByRole('dialog', { name: 'Редактировать задачу' });
  await expect(edit.getByLabel('Комментарий', { exact: true })).toHaveValue(comment);
  await edit.getByLabel('Название', { exact: true }).fill(renamed);
  await edit.getByRole('button', { name: 'Сохранить' }).tap();
  await expect(button(page, `Сделать: ${renamed}`)).toBeVisible();
  await page.reload();
  await button(page, `Сделать: ${renamed}`).tap();
  const done = page.getByRole('button', { name: /Сделано сегодня · 1/ });
  await expect(done).toBeVisible();
  expect((await page.reload())?.fromServiceWorker()).toBe(true);
  await expect(done).toBeVisible();
  if (await done.getAttribute('aria-expanded') === 'false') await done.tap();
  await expect(page.getByText(renamed, { exact: true })).toBeVisible();
  await expectNoOverflow(page);
});

test('a phone opens unvisited sections and saves a reward with no network', async ({ page: installer }) => {
  const page = await openOffline(installer);
  const visit = (id: string) => page.locator(`[data-nav-tab="${id}"]`).tap();
  const progress = (name: string) => page.getByRole('tab', { name, exact: true }).tap();
  await visit('progress');
  await progress('Аналитика');
  const tasks = button(page, 'Задачи');
  await tasks.tap();
  await expect(tasks).toHaveAttribute('aria-pressed', 'true');
  await expectNoOverflow(page);

  await progress('Навыки');
  const skill = page.locator('.tm-stat-label-button').filter({ hasText: 'Excel' });
  await skill.tap();
  await expect(skill).toHaveAttribute('aria-expanded', 'true');
  await expectNoOverflow(page);

  await progress('Магазин');
  const reward = 'Прогулка в парке';
  await page.getByPlaceholder('Название', { exact: true }).fill(reward);
  await page.getByPlaceholder('Цена', { exact: true }).fill('10');
  await button(page, 'Добавить').tap();
  await expect(page.getByText(reward, { exact: true })).toBeVisible();
  expect((await page.reload())?.fromServiceWorker()).toBe(true);
  await expect(page.getByText(reward, { exact: true })).toBeVisible();
  await expectNoOverflow(page);

  await visit('projects');
  await expect(button(page, '+ Проект').first()).toBeVisible();
  await expectNoOverflow(page);
  await visit('calendar');
  await button(page, 'Неделя').tap();
  await expect(button(page, 'Неделя')).toHaveAttribute('aria-pressed', 'true');
  await expectNoOverflow(page);
  await visit('notes');
  await expect(button(page, '+ Новая заметка')).toBeVisible();
  await expectNoOverflow(page);
  await page.goBack();
  await expect(button(page, 'Неделя')).toBeVisible();
  await visit('settings');
  await expect(button(page, 'Проверить обновление')).toBeVisible();
  await expectNoOverflow(page);
});
