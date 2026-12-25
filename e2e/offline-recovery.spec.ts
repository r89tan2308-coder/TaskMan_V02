import { expect } from '@playwright/test';
import { test } from './fixtures';

test('a fresh installation loads an unvisited page offline before any reload', async ({ page, context }) => {
  await page.goto('/');
  // Do not explicitly wait for serviceWorker.ready or reload the page.
  await page.locator('[data-nav-tab="settings"]').click();
  await expect(page.getByText('TaskMan готов к работе без сети.')).toBeVisible();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.locator('[data-nav-tab="progress"]').click();
  await page.locator('[data-progress-tab="analytics"]').click();
  await expect(page.getByRole('region', { name: 'Еженедельный обзор' })).toBeVisible();
  expect(await page.evaluate(() => performance.getEntriesByType('navigation').map(
    entry => (entry as PerformanceNavigationTiming).type
  ))).toEqual(['navigate']);
});

test('retries a failed installation from Settings and reopens through Workbox without a network', async ({ page, context }) => {
  await page.addInitScript(() => {
    const container = navigator.serviceWorker;
    if (container.controller) return;
    const register = container.register.bind(container);
    let failures = 2;
    container.register = (...args) => {
      if (failures-- > 0) return Promise.reject(new TypeError('Simulated service worker download failure'));
      return register(...args);
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  const check = page.getByRole('button', { name: 'Проверить обновление', exact: true });
  const unavailable = page.getByText(/Офлайн-режим пока недоступен/);
  await expect(unavailable).toBeVisible();
  await check.click();
  await expect(check).toBeEnabled();
  await expect(unavailable).toBeVisible();
  await expect(page.getByText('Обновлений нет.')).toHaveCount(0);

  await check.click();
  await expect(page.getByText('TaskMan готов к работе без сети.')).toBeVisible();
  await expect(check).toBeEnabled();
  await context.setOffline(true);
  const response = await page.reload();
  expect(response?.fromServiceWorker()).toBe(true);
  await expect(page.locator('[data-nav-tab="settings"]')).toHaveAttribute('aria-current', 'page');
  await page.locator('[data-nav-tab="today"]').click();
  await expect(page.getByRole('button', { name: '+ Задача', exact: true })).toBeVisible();
});
