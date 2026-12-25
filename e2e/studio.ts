import { expect, type Locator, type Page } from '@playwright/test';

export async function openStudio(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Настройки').click();
  await button('Интерфейс').click();
  await button('Studio 3D').click();
  await button('Сегодня').first().click();
  await expect(page.locator('[data-studio3d-ready="true"]')).toBeVisible({ timeout: 20_000 });
}

// Studio labels project the hit areas of controls rendered on the canvas.
export async function tapStudioControl(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const rect = await control.boundingBox();
  if (!rect) throw new Error('Studio control is not visible');
  await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
}
