import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

const loadedFiles = (page: Page) => page.evaluate(() =>
  performance.getEntriesByType('resource').map(item => new URL(item.name).pathname)
);

async function openAppearance(page: Page) {
  await page.locator('[data-nav-tab="settings"]').click();
  await page.getByRole('button', { name: 'Интерфейс', exact: true }).click();
}

async function chooseTheme(page: Page, name: string, property: string) {
  const option = page.getByRole('button', { name, exact: true });
  await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.locator('.tm-app').evaluate((root, key) =>
    getComputedStyle(root).getPropertyValue(key).trim(), property
  )).not.toBe('');
}

test('themes load on demand and a disabled pet stays out of the page on reload', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.tm-app')).toHaveClass(/tm-theme-classic/);
  await expect(page.locator('.tm-pet-sprite')).toBeVisible();
  const resources = await loadedFiles(page);
  expect(resources.some(file => /\/(elegant-theme|handdrawn|hud-theme|instrument|studio3d)-/.test(file))).toBe(false);
  await expect(page.locator('link[href*="fonts.googleapis.com"]')).toHaveCount(0);

  await openAppearance(page);
  await page.getByRole('checkbox', { name: 'Vexa-компаньон' }).uncheck();
  await expect(page.locator('.tm-pet')).toHaveCount(0);
  await chooseTheme(page, 'Elegant', '--tm-elegant-bg');
  await page.locator('[data-nav-tab="today"]').click();
  await page.reload();
  await expect(page.locator('.tm-app')).toHaveClass(/tm-theme-elegant/);
  await expect(page.locator('.tm-elegant-today-context')).toBeVisible();
  await openAppearance(page);
  await expect(page.getByRole('checkbox', { name: 'Vexa-компаньон' })).not.toBeChecked();
  expect((await loadedFiles(page)).some(file => /\/(AppPet|vexa-atlas|parchment-texture)-/.test(file))).toBe(false);
  await page.getByRole('checkbox', { name: 'Vexa-компаньон' }).check();
  await expect(page.locator('.tm-pet-sprite')).toHaveCSS('background-image', /vexa-atlas-/);
});

test('cached textures and previously unopened themes work without a network', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  expect((await page.reload())?.fromServiceWorker()).toBe(true);
  await expect(page.locator('.tm-app')).toHaveClass(/tm-theme-classic/);
  await expect(page.locator('.tm-pet-sprite')).toBeVisible();
  const dimensions = await page.evaluate(async () => Promise.all(['.tm-app', '.tm-pet-sprite'].map(async selector => {
    const image = new Image();
    const style = getComputedStyle(document.querySelector(selector)!).backgroundImage;
    image.src = style.match(/url\("([^"]+)"\)/)?.[1] ?? '';
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  })));
  expect(dimensions).toEqual([[1024, 1536], [1536, 1872]]);

  await openAppearance(page);
  await chooseTheme(page, 'Elegant', '--tm-elegant-bg');
  await chooseTheme(page, 'Instrumental', '--tm-inst-skin-chassis');
  await chooseTheme(page, 'HUD', '--tm-hud-cyan');
  await chooseTheme(page, 'Рукописный', '--paper');
  await chooseTheme(page, 'Studio 3D', '--studio-ink');
  await chooseTheme(page, 'Retro', '--tm-font-title');
  await chooseTheme(page, 'Classic', '--tm-classic-parchment');
  await expect(page.locator('link[href*="fonts.googleapis.com"]')).toHaveCount(0);
});
