import { expect } from '@playwright/test';
import { test } from './fixtures';

test('opens the matching note and restores the search, queue and a separate draft', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-nav-tab="notes"]').click();
  const add = page.getByRole('button', { name: '+ Новая заметка' });
  const title = page.getByPlaceholder('Название заметки');
  const body = page.getByPlaceholder('Полный текст заметки');
  await add.click();
  await title.fill('План поездки');
  await page.getByPlaceholder('Короткое описание').fill('Лето');
  await body.fill('Ранние планы. '.repeat(40) + 'Увидеть водопад утром');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(body).toHaveCount(0);
  await add.click();
  await title.fill('Второй черновик');
  await body.fill('Отдельный текст');

  await page.locator('[data-nav-tab="today"]').click();
  const next = page.locator('.tm-queue-tab').filter({ hasText: 'Далее' });
  await next.click();
  const search = page.locator('#task-search-inline');
  await search.fill('водопад');
  const result = page.getByRole('button', { name: /План поездки/ });
  await expect(result).toContainText('Увидеть водопад утром');
  await expect(result.locator('mark')).toHaveText('водопад');
  await result.press('Enter');
  const note = page.getByRole('button', { name: 'Свернуть План поездки' });
  await expect(note).toBeFocused();
  await expect(note).toHaveAttribute('aria-expanded', 'true');
  await expect(body).toHaveValue('Отдельный текст');

  await page.reload();
  await expect(note).toHaveAttribute('aria-expanded', 'true');
  await expect(body).toHaveValue('Отдельный текст');
  await page.goBack();
  await expect(search).toHaveValue('водопад');
  await expect(result).toBeVisible();
  await expect(result).toBeFocused();
  await page.goForward();
  await expect(note).toBeFocused();
  await page.goBack();
  await search.clear();
  await expect(next).toHaveAttribute('aria-pressed', 'true');
});

test('opens the exact skill, characteristic and wheel area and restores progress tabs', async ({ page }) => {
  await page.goto('/');
  const search = page.locator('#task-search-inline');
  for (const name of ['Excel', 'Выносливость', 'Здоровье']) {
    await search.fill(name);
    await page.locator('.tm-search-result-card').filter({ hasText: name }).click();
    await expect(page.locator('[data-progress-tab="skills"]')).toHaveAttribute('aria-selected', 'true');
    const item = name === 'Здоровье'
      ? page.locator('.tm-wheel-legend-item').filter({ hasText: name })
      : page.locator('.tm-stat-label-button').filter({ hasText: name });
    await expect(item).toBeFocused();
    if (name !== 'Здоровье') await expect(item).toHaveAttribute('aria-expanded', 'true');
    if (name === 'Excel') {
      const shop = page.locator('[data-progress-tab="shop"]');
      await shop.click();
      await page.reload();
      await expect(shop).toHaveAttribute('aria-selected', 'true');
      await page.goBack();
      await expect(item).toBeFocused();
      await page.goForward();
      await expect(shop).toHaveAttribute('aria-selected', 'true');
      await page.goBack();
      await expect(item).toBeFocused();
    }
    await page.goBack();
    await expect(search).toHaveValue(name);
  }
});

test('the settings back button consumes the nested page without trapping browser Back', async ({ page }) => {
  await page.goto('/');
  const settings = page.locator('[data-nav-tab="settings"]');
  await settings.click();
  await settings.click();
  await page.getByRole('button', { name: 'Мануал', exact: true }).click();
  const projectsSection = page.locator('#manual-projects');
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await expect(projectsSection).toBeFocused();
  await expect(page).toHaveURL(/#\/manual$/);
  await page.getByRole('button', { name: 'Назад в настройки' }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await page.goBack();
  await expect(page.locator('[data-nav-tab="today"]')).toHaveAttribute('aria-current', 'page');
  await page.goForward();
  await expect(settings).toHaveAttribute('aria-current', 'page');
  await page.goForward();
  await expect(page.getByRole('button', { name: 'Назад в настройки' })).toBeVisible();
});

test('Back and Forward preserve an unfinished task until the user chooses to discard it', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-nav-tab="settings"]').click();
  await page.locator('[data-nav-tab="today"]').click();
  await page.locator('[data-nav-tab="notes"]').click();
  await page.goBack();
  await page.getByRole('button', { name: '+ Задача', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая задача' });
  const title = editor.getByLabel('Название', { exact: true });
  await title.fill('Уточнить время');
  const prompt = page.getByRole('alertdialog');
  for (const direction of ['goBack', 'goForward'] as const) {
    await page[direction]();
    await prompt.getByRole('button', { name: 'Продолжить редактирование' }).click();
    await expect(page).toHaveURL(/#\/today$/);
    await expect(title).toHaveValue('Уточнить время');
    await expect(prompt).toHaveCount(0);
  }
  await page.goBack();
  await prompt.getByRole('button', { name: 'Выйти без сохранения' }).click();
  await expect(page.locator('[data-nav-tab="settings"]')).toHaveAttribute('aria-current', 'page');
  await page.goForward();
  await expect(page.locator('[data-nav-tab="today"]')).toHaveAttribute('aria-current', 'page');
  await expect(editor).toHaveCount(0);
  await expect(page.getByText('Уточнить время')).toHaveCount(0);
});
