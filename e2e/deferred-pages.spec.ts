import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

// Separate page imports from the service worker's independent offline downloads.
test.use({ serviceWorkers: 'block' });

const pageModules = (page: Page) => page.evaluate(() =>
  performance.getEntriesByType('resource').flatMap(entry => {
    const match = new URL(entry.name).pathname.match(/\/assets\/(\w+Page)-[^/]+\.js$/);
    return match ? [match[1]] : [];
  })
);

test('the Today screen and each progress tab load only the sections visited', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#task-search-inline')).toBeVisible();
  expect(await pageModules(page)).toEqual([]);
  await page.locator('[data-nav-tab="progress"]').click();
  await expect(page.getByRole('button', { name: 'Задачи', exact: true })).toBeVisible();
  expect(await pageModules(page)).toEqual(['AnalyticsPage']);
  await page.locator('[data-progress-tab="skills"]').click();
  await expect(page.locator('.tm-stat-label-button').filter({ hasText: 'Excel' })).toBeVisible();
  expect(await pageModules(page)).toEqual(['AnalyticsPage', 'SkillsPage']);
  await page.locator('[data-progress-tab="shop"]').click();
  await expect(page.getByPlaceholder('Цена', { exact: true })).toBeVisible();
  await page.locator('[data-progress-tab="analytics"]').click();
  await expect(page.getByRole('button', { name: 'Задачи', exact: true })).toBeVisible();
  expect(await pageModules(page)).toEqual(['AnalyticsPage', 'SkillsPage', 'ShopPage']);
});

test('a missing section leaves the navigation and existing tasks usable', async ({ page }) => {
  await page.route('**/assets/NotesPage-*.js', route => route.abort());
  await page.goto('/');
  await page.locator('[data-nav-tab="notes"]').click();
  await expect(page.getByRole('alert')).toContainText('Не удалось загрузить раздел');
  await page.locator('[data-nav-tab="today"]').click();
  await expect(page.getByRole('button', { name: '+ Задача', exact: true })).toBeEnabled();
  await page.unroute('**/assets/NotesPage-*.js');
  await page.goto('/#/notes');
  await page.reload();
  await expect(page.getByRole('button', { name: '+ Новая заметка' })).toBeVisible();
});
