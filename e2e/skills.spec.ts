import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

async function showSkills(page: Page) {
  await page.goto('/');
  await page.locator('[data-nav-tab="progress"]').click();
  await page.getByRole('tab', { name: 'Навыки' }).click();
  await expect(page.locator('.tm-skills-panel-left .tm-stat-label').first()).toBeVisible();
}

async function editGroup(page: Page, group: 'Характеристики' | 'Навыки') {
  await page.getByRole('heading', { name: group, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Редактировать ' + group.toLowerCase() });
  await expect(dialog).toBeVisible();
  return {
    dialog,
    name: dialog.getByPlaceholder('Название', { exact: true }).first(),
    goal: dialog.getByRole('spinbutton').nth(1),
    note: dialog.getByPlaceholder('Добавить заметку').first(),
    save: dialog.getByRole('button', { name: 'Сохранить', exact: true })
  };
}

test('editing a skill from a stale tab preserves a characteristic, its goal and its note', async ({ page, context }) => {
  const other = await context.newPage();
  await showSkills(page);
  await showSkills(other);
  const characteristic = await editGroup(page, 'Характеристики');
  const skill = await editGroup(other, 'Навыки');
  await characteristic.name.fill('Тестовая характеристика');
  await characteristic.goal.fill('7');
  await characteristic.note.fill('Заметка первой вкладки');
  await characteristic.save.click();
  await expect(characteristic.dialog).toHaveCount(0);
  await skill.name.fill('Тестовый навык');
  await skill.save.click();
  await expect(skill.dialog).toHaveCount(0);

  await showSkills(page);
  await expect(page.getByText('Тестовый навык', { exact: true })).toBeVisible();
  const reopened = await editGroup(page, 'Характеристики');
  await expect(reopened.name).toHaveValue('Тестовая характеристика');
  await expect(reopened.goal).toHaveValue('7');
  await expect(reopened.note).toHaveValue('Заметка первой вкладки');
});

test('a conflicting skill edit leaves the local input available without overwriting the other tab', async ({ page, context }) => {
  const other = await context.newPage();
  await showSkills(page);
  await showSkills(other);
  const first = await editGroup(page, 'Навыки');
  const second = await editGroup(other, 'Навыки');
  await first.name.fill('Сохранённый навык');
  await second.name.fill('Несохранённая правка');
  await first.save.click();
  await expect(first.dialog).toHaveCount(0);
  await second.save.click();
  const conflict = other.getByRole('dialog').filter({ hasText: /Данные изменились в другой вкладке/ });
  await expect(conflict).toBeVisible();
  await conflict.getByRole('button').click();
  await expect(second.name).toHaveValue('Несохранённая правка');
  await showSkills(page);
  await expect(page.getByText('Сохранённый навык', { exact: true })).toBeVisible();
});
