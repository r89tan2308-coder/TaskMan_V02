import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './fixtures';

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const editor = (page: Page) => page.getByRole('dialog', { name: 'Редактировать проект' });
const title = (page: Page) => editor(page).getByLabel('Название', { exact: true });
const description = (page: Page) => editor(page).getByLabel('Описание', { exact: true });
const cost = (page: Page) => page.getByPlaceholder('Цена', { exact: true }).last();
const rewardName = (page: Page) => page.getByPlaceholder('Название', { exact: true }).last();

async function dismiss(page: Page, message: string) {
  const alert = page.getByRole('dialog', { name: 'Сообщение' });
  await expect(alert).toContainText(message);
  await button(alert, 'OK').click();
}

async function saveProject(page: Page) {
  await button(editor(page), 'Сохранить').click();
  await expect(editor(page)).toHaveCount(0);
}

test('projects merge separate fields, reject overlapping changes and preserve the draft', async ({ page, context }) => {
  await page.goto('/#/projects');
  await button(page, '+ Проект').first().click();
  const create = page.getByRole('dialog', { name: 'Новый проект' });
  await create.getByLabel('Название', { exact: true }).fill('Проект А');
  await button(create, 'Сохранить').click();
  await expect(create).toHaveCount(0);
  const other = await context.newPage();
  await other.goto('/#/projects');
  for (const tab of [page, other]) {
    await tab.getByRole('button', { name: /Проект А/ }).click();
    await button(tab, 'Изменить проект').click();
    await expect(title(tab)).toHaveValue('Проект А');
  }
  await title(page).fill('Общее название');
  await description(other).fill('Новое описание');
  await saveProject(page);
  await saveProject(other);
  await button(other, 'Изменить проект').click();
  await expect(title(other)).toHaveValue('Общее название');
  await expect(description(other)).toHaveValue('Новое описание');

  await button(page, 'Изменить проект').click();
  await title(page).fill('Сохранённая версия');
  await title(other).fill('Мой черновик');
  await saveProject(page);
  await button(editor(other), 'Сохранить').click();
  await dismiss(other, 'изменились данные проекта');
  await expect(title(other)).toHaveValue('Мой черновик');
  await button(editor(other), 'Отмена').click();
  await button(other, 'Изменить проект').click();
  await expect(title(other)).toHaveValue('Сохранённая версия');
  await expect(description(other)).toHaveValue('Новое описание');
});

async function createReward(page: Page) {
  await page.goto('/#/progress/shop');
  await rewardName(page).fill('Перерыв');
  await cost(page).fill('1');
  await button(page, 'Добавить').click();
  await expect(button(page, 'Изменить')).toBeVisible();
}

async function deleteReward(page: Page) {
  await button(page, 'Удалить').click();
  await button(page.getByRole('alertdialog'), 'Удалить').click();
}

test('a stale shop editor keeps its text but cannot recreate a deleted reward', async ({ page, context }) => {
  await createReward(page);
  const other = await context.newPage();
  await other.goto('/#/progress/shop');
  await button(other, 'Изменить').click();
  await rewardName(other).fill('Мой черновик');
  await deleteReward(page);
  await expect(button(page, 'Изменить')).toHaveCount(0);
  await button(other, 'Сохранить').click();
  await dismiss(other, 'изменена или удалена');
  await expect(rewardName(other)).toHaveValue('Мой черновик');
  await button(other, 'Отмена').click();
  await expect(button(other, 'Изменить')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/Наград пока нет/)).toBeVisible();
});

test('a stale deletion cannot remove a changed reward and its latest price', async ({ page, context }) => {
  await createReward(page);
  const other = await context.newPage();
  await other.goto('/#/progress/shop');
  await expect(other.getByText('Цена: 1 XP', { exact: true })).toBeVisible();
  await button(page, 'Изменить').click();
  await cost(page).fill('4');
  await button(page, 'Сохранить').click();
  await expect(page.getByText('Цена: 4 XP', { exact: true })).toBeVisible();
  await deleteReward(other);
  await dismiss(other, 'изменились данные магазина');
  await expect(other.getByText('Цена: 4 XP', { exact: true })).toBeVisible();
});

test('a purchase requires the displayed price and renewed consent after the price changes', async ({ page, context }) => {
  await page.goto('/');
  const quick = page.getByRole('textbox', { name: 'Быстрая задача' });
  await quick.fill('Заработать опыт');
  await quick.press('Enter');
  await button(page, 'Сделать: Заработать опыт').click();
  await expect(page.getByRole('button', { name: /Сделано сегодня · 1/ })).toBeVisible();
  await createReward(page);
  const other = await context.newPage();
  await other.goto('/#/progress/shop');
  await expect(other.getByText('Цена: 1 XP', { exact: true })).toBeVisible();
  await button(page, 'Изменить').click();
  await cost(page).fill('4');
  await button(page, 'Сохранить').click();
  await expect(page.getByText('Цена: 4 XP', { exact: true })).toBeVisible();
  await button(other, 'Купить').click();
  await dismiss(other, 'XP не списаны');
  await expect(other.getByText('Цена: 4 XP', { exact: true })).toBeVisible();
  await expect(other.getByText('XP: 5', { exact: true })).toBeVisible();
  await button(other, 'Купить').click();
  await expect(other.getByText('XP: 1', { exact: true })).toBeVisible();
  await other.reload();
  await expect(other.getByText('XP: 1', { exact: true })).toBeVisible();
});
