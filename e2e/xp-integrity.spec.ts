import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

test.use({ timezoneId: 'Europe/Moscow' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function createTask(page: Page) {
  await page.clock.setFixedTime(new Date('2026-05-06T12:00:00+03:00'));
  await page.goto('/');
  const quick = page.getByRole('textbox', { name: 'Быстрая задача' });
  await quick.fill('Проверить план');
  await quick.press('Enter');
  await expect(button(page, 'Сделать: Проверить план')).toBeVisible();
}

async function alert(page: Page, message: string) {
  const dialog = page.getByRole('dialog').filter({ hasText: message });
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);
}

test('the same backdated mark cannot earn XP twice even with a later skip', async ({ page }) => {
  await createTask(page);
  await page.goto('/#/log');
  await button(page, '✕').click();
  await expect(page.getByText('XP: -5', { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Записывать событие задним числом' }).check();
  const date = page.locator('input[type="datetime-local"]');
  await date.fill('2026-05-05T10:00');
  await button(page, '✓').click();
  await expect(page.getByText('XP: +5', { exact: true })).toBeVisible();
  await button(page, '✓').click();
  await expect(button(page, '✓')).toBeEnabled();
  await date.fill('2026-05-05T10:01');
  await button(page, '✓').click();
  await expect(button(page, '✓')).toBeEnabled();
  // The diary groups marks by day. Check the actual number of persisted rows too.
  await page.goto('/#/ledger');
  await expect(page.locator('.tm-card')).toHaveCount(2);
  await expect(page.getByText('+5', { exact: true })).toHaveCount(1);
  await expect(page.getByText('-5', { exact: true })).toHaveCount(1);
});

test('the diary and task menu both reject future timestamps without changing XP', async ({ page }) => {
  await createTask(page);
  await button(page, 'Ещё действия: Проверить план').click();
  await page.getByRole('menuitem', { name: 'Записать на дату' }).click();
  const form = page.getByRole('dialog', { name: 'Записать на дату' });
  await form.getByLabel('Дата и время').fill('2026-05-06T12:01');
  await form.getByRole('button', { name: 'Записать', exact: true }).click();
  await alert(page, 'Укажите корректную дату');
  await expect(form).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/#/log');
  await page.getByRole('checkbox', { name: 'Записывать событие задним числом' }).check();
  await page.locator('input[type="datetime-local"]').fill('2026-05-15T10:00');
  for (const mark of ['✓', '✕']) {
    await button(page, mark).click();
    await alert(page, 'Укажите корректную дату');
  }
  await page.goto('/#/ledger');
  await expect(page.getByText('Событий пока нет')).toBeVisible();
});

test('neither side of an undone completion can be independently deleted, including from a stale tab', async ({ page, context }) => {
  await createTask(page);
  await button(page, 'Сделать: Проверить план').click();
  const ledger = await context.newPage();
  await ledger.goto('/#/ledger');
  const row = (amount: string) => ledger.locator('.tm-card').filter({
    has: ledger.getByText(amount, { exact: true })
  });
  await expect(row('+5')).toBeVisible();
  await page.locator('.tm-completed-today-undo').click();
  await expect(button(page, 'Сделать: Проверить план')).toBeVisible();
  for (const amount of ['+5', '-5']) {
    await row(amount).getByRole('button', { name: 'Удалить' }).click();
    await ledger.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
    await alert(ledger, 'Выполнение и его отмена связаны');
    await ledger.reload();
    await expect(ledger.locator('.tm-card')).toHaveCount(2);
  }
  await ledger.goto('/#/settings');
  await expect(ledger.getByText('Текущий баланс: 0 XP')).toBeVisible();
});

test('a stale balance edit keeps the draft for review, and a blank value cannot reset XP', async ({ page, context }) => {
  const field = (p: Page) => p.locator('.tm-panel-soft').filter({ hasText: 'Баланс XP' }).last();
  const amount = (p: Page) => field(p).getByRole('spinbutton');
  const save = (p: Page) => field(p).getByRole('button', { name: 'Сохранить', exact: true }).click();
  const edit = async (p: Page, value: string) => {
    await button(p, 'Изменить баланс XP').click();
    await amount(p).fill(value);
  };
  const balance = (p: Page, xp: number) => expect(p.getByText(`Текущий баланс: ${xp} XP`)).toBeVisible();
  await page.goto('/#/settings');
  await edit(page, '100');
  await save(page);
  await balance(page, 100);
  const other = await context.newPage();
  await other.goto('/#/settings');
  await balance(other, 100);
  await edit(other, '70');
  await edit(page, '90');
  await save(page);
  await balance(page, 90);
  await save(other);
  await alert(other, 'Баланс изменился');
  await balance(other, 90);
  await expect(amount(other)).toHaveValue('70');
  await save(other);
  await balance(other, 70);
  await edit(other, '');
  await save(other);
  await alert(other, 'Некорректное значение XP');
  await balance(other, 70);
  await amount(other).fill('0');
  await save(other);
  await expect(amount(other)).toHaveCount(0);
  await balance(other, 0);
  await page.goto('/#/ledger');
  await expect(page.locator('.tm-card')).toHaveCount(4);
  for (const value of ['+100', '-10', '-20', '-70']) {
    await expect(page.getByText(value, { exact: true })).toBeVisible();
  }
});
