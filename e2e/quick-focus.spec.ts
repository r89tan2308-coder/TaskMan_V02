import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

const input = (page: Page) => page.getByRole('textbox', { name: 'Быстрая задача', exact: true });
const menu = (page: Page, title: string) => page.getByRole('button', { name: `Ещё действия: ${title}`, exact: true });
const focus = (page: Page) => page.getByRole('dialog', { name: 'Режим фокуса' });

async function add(page: Page, title: string) {
  await input(page).fill(title);
  await input(page).press('Enter');
  await expect(menu(page, title.trim())).toBeVisible();
}

async function openFocus(page: Page, title: string) {
  await menu(page, title).click();
  await page.getByRole('menuitem', { name: 'Режим фокуса' }).click();
}

test('quick entry trims titles, follows the queue and supports undo', async ({ page }) => {
  await page.goto('/');
  const next = page.locator('.tm-queue-tab').filter({ hasText: 'Далее' });
  await next.click();
  const submit = page.locator('.tm-quick-task').getByRole('button', { name: 'Добавить' });
  await input(page).fill('  ');
  await expect(submit).toBeDisabled();
  await add(page, '  Купить бумагу  ');
  await expect(input(page)).toHaveValue('');
  await expect(input(page)).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await input(page).fill('Проверить принтер');
  await submit.click();
  await expect(menu(page, 'Проверить принтер')).toBeVisible();
  await page.locator('.tm-task-action-notice').getByRole('button', { name: 'Отменить' }).click();
  await expect(menu(page, 'Проверить принтер')).toHaveCount(0);
  await page.reload();
  await page.locator('.tm-queue-tab').filter({ hasText: 'Сегодня' }).click();
  await expect(menu(page, 'Купить бумагу')).toHaveCount(0);
  await next.click();
  await expect(menu(page, 'Купить бумагу')).toBeVisible();
  await expect(menu(page, 'Проверить принтер')).toHaveCount(0);
});

test('focus keeps a paused timer and progress on reload and only completes explicitly', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-06-17T10:00:00Z') });
  await page.goto('/');
  const title = 'Разобрать черновик';
  await add(page, title);
  await openFocus(page, title);
  const sheet = focus(page);
  const timer = sheet.getByRole('timer');
  const button = (name: string) => sheet.getByRole('button', { name, exact: true });
  await expect(timer).toHaveText('25:00');
  await button('5 мин').click();
  await button('Начать').click();
  await page.clock.fastForward(61_000);
  await expect(timer).toHaveText(/^03:5\d$/);
  await button('Пауза').click();
  await expect(button('Продолжить')).toBeVisible();
  const paused = await timer.textContent();
  await page.clock.fastForward(120_000);
  await expect(timer).toHaveText(paused!);
  await sheet.getByRole('spinbutton').fill('40');
  await expect(sheet.getByRole('slider')).toHaveValue('40');
  await button('Свернуть').click();
  await page.reload();
  await page.locator('.tm-focus-resume').click();
  await expect(sheet.getByRole('heading', { name: title })).toBeVisible();
  await expect(sheet.getByRole('slider')).toHaveValue('40');
  await expect(timer).toHaveText(paused!);
  await button('Продолжить').click();
  await expect(button('Пауза')).toBeVisible();
  await page.reload();
  await page.locator('.tm-focus-resume').click();
  await expect(button('Пауза')).toBeVisible();
  await page.clock.fastForward(300_000);
  await expect(timer).toHaveText('00:00');
  await expect(sheet.getByRole('status')).toContainText('Время вышло');
  await button('Завершить задачу').click();
  await expect(sheet).toHaveCount(0);
  await page.reload();
  await expect(input(page)).toBeVisible();
  await expect(page.locator('.tm-focus-resume')).toHaveCount(0);
  await expect(menu(page, title)).toHaveCount(0);
});

test.describe('offline on a phone', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  test('switching tasks protects a running timer', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await context.setOffline(true);
    expect((await page.reload())?.fromServiceWorker()).toBe(true);
    await input(page).fill('Макет');
    const submit = page.locator('.tm-quick-task').getByRole('button', { name: 'Добавить' });
    await expect(submit.locator('svg')).toBeVisible();
    await submit.tap();
    await expect(menu(page, 'Макет')).toBeVisible();
    await add(page, 'Текст');
    await openFocus(page, 'Макет');
    const sheet = focus(page);
    await expect(sheet).toBeVisible();
    expect(await sheet.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(sheet.getByRole('spinbutton')).toBeInViewport({ ratio: 1 });
    await sheet.getByRole('button', { name: 'Начать' }).tap();
    await sheet.getByRole('button', { name: 'Свернуть' }).tap();
    await openFocus(page, 'Текст');
    await page.getByRole('button', { name: 'Отмена', exact: true }).tap();
    await expect(page.locator('.tm-focus-resume')).toContainText('Макет');
    await openFocus(page, 'Текст');
    await page.getByRole('button', { name: 'Перейти', exact: true }).tap();
    await expect(sheet.getByRole('heading', { name: 'Текст' })).toBeVisible();
    await expect(sheet.getByRole('timer')).toHaveText('25:00');
    await sheet.getByRole('button', { name: 'Выйти из фокуса' }).tap();
    await expect(page.locator('.tm-focus-resume')).toHaveCount(0);
  });
});
