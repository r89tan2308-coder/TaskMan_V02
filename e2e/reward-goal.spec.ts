import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function earnFive(page: Page, task: string) {
  const quick = page.getByRole('textbox', { name: 'Быстрая задача' });
  await quick.fill(task);
  await quick.press('Enter');
  await button(page, 'Сделать: ' + task).click();
  await expect(button(page, 'Сделать: ' + task)).toHaveCount(0);
}

test('a redeemed one-time reward stays off Today after earning another 5 XP', async ({ page }) => {
  await page.goto('/#/progress/shop');
  await page.getByPlaceholder('Название', { exact: true }).fill('Билет в кино');
  await page.getByPlaceholder('Цена', { exact: true }).fill('5');
  await page.getByRole('checkbox', { name: 'Повторяемая' }).uncheck();
  await button(page, 'Добавить').click();
  await expect(button(page, 'Купить')).toBeDisabled();
  await page.goto('/#/today');
  const goal = page.locator('.tm-today-reward-strip');
  await expect(goal).toContainText('Билет в кино');
  await earnFive(page, 'Разобрать почту');
  await expect(goal).toHaveAttribute('data-reward-state', 'unlocked');
  await page.goto('/#/progress/shop');
  await button(page, 'Купить').click();
  await expect(page.getByText('Уже куплено', { exact: true })).toBeVisible();
  await expect(page.getByText('Недостаточно XP', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await page.goto('/#/today');
  await earnFive(page, 'Полить цветы');
  await expect(goal).toHaveAttribute('data-reward-state', 'empty');
  await expect(goal).toContainText('Все награды получены');
  await expect(goal).not.toContainText('Билет в кино');
  await page.reload();
  await expect(page.getByRole('button', { name: /Сделано сегодня · 2/ })).toBeVisible();
  await expect(goal).toHaveAttribute('data-reward-state', 'empty');
  await page.goto('/#/progress/shop');
  await expect(page.getByText('XP: 5', { exact: true })).toBeVisible();
  await expect(button(page, 'Купить')).toBeDisabled();
  await expect(page.getByText('Уже куплено', { exact: true })).toBeVisible();
});

test('a pinned reward returns without a reload when its cooldown ends', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-25T10:00:00Z') });
  await page.goto('/');
  await earnFive(page, 'Зарядка');
  await earnFive(page, 'Завтрак');
  await page.goto('/#/progress/shop');
  const create = async (name: string, cost: number) => {
    await page.getByPlaceholder('Название', { exact: true }).fill(name);
    await page.getByPlaceholder('Цена', { exact: true }).fill(String(cost));
    await button(page, 'Добавить').click();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  };
  await page.getByPlaceholder('Кулдаун (ч)').fill('1');
  await create('Перерыв', 5);
  await page.getByRole('button', { name: /Перерыв/ }).click();
  await button(page, 'Показать на главной').click();
  await expect(button(page, 'Убрать с главной')).toBeEnabled();
  await button(page, 'Купить').click();
  await expect(button(page, 'Купить')).toBeDisabled();
  await create('Прогулка', 10);
  await page.goto('/#/today');
  const goal = page.locator('.tm-today-reward-strip');
  await expect(goal).toContainText('Прогулка');
  await page.clock.fastForward(3_600_000);
  await expect(goal).toContainText('Перерыв');
  await expect(goal).toHaveAttribute('data-reward-state', 'unlocked');
});
