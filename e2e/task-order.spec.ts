import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { openStudio, tapStudioControl } from './studio';

test.use({
  hasTouch: true,
  viewport: { width: 360, height: 740 },
  launchOptions: { args: ['--enable-unsafe-swiftshader'] }
});

async function createTodayTasks(page: Page, titles: string[]) {
  await page.goto('/');
  for (const title of titles) {
    await page.getByRole('button', { name: '+ Задача', exact: true }).tap();
    const editor = page.getByRole('dialog', { name: 'Новая задача' });
    await editor.getByLabel('Название', { exact: true }).fill(title);
    await editor.getByLabel('Очередь', { exact: true }).selectOption('today');
    await editor.getByRole('button', { name: 'Создать' }).tap();
    await expect(editor).toHaveCount(0);
  }
}

test('touch and keyboard reorder the queue, respect its ends and allow undo', async ({ page }) => {
  await createTodayTasks(page, ['Пункт А', 'Пункт Б', 'Пункт В']);
  const titles = page.locator('.tm-task-title-trigger .tm-task-title');
  const menu = (title: string) => page.getByRole('button', { name: `Ещё действия: ${title}`, exact: true });
  const up = page.getByRole('menuitem', { name: 'Выше', exact: true });
  const down = page.getByRole('menuitem', { name: 'Ниже', exact: true });
  await expect(titles).toHaveText(['Пункт В', 'Пункт Б', 'Пункт А']);

  await menu('Пункт В').tap();
  await expect(up).toBeDisabled();
  await down.tap();
  await expect(titles).toHaveText(['Пункт Б', 'Пункт В', 'Пункт А']);
  await page.locator('.tm-task-action-notice').getByRole('button', { name: 'Отменить', exact: true }).tap();
  await expect(titles).toHaveText(['Пункт В', 'Пункт Б', 'Пункт А']);

  await menu('Пункт А').press('Enter');
  await expect(down).toBeDisabled();
  await up.press('Enter');
  await expect(titles).toHaveText(['Пункт В', 'Пункт А', 'Пункт Б']);
  await page.reload();
  await expect(titles).toHaveText(['Пункт В', 'Пункт А', 'Пункт Б']);

  await page.locator('#task-search-inline').fill('Пункт');
  await menu('Пункт А').tap();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(up).toHaveCount(0);
  await expect(down).toHaveCount(0);
});

test('Studio touch controls reorder the same tasks as the standard list', async ({ page }) => {
  await createTodayTasks(page, ['Кадр А', 'Кадр Б']);
  await openStudio(page);
  // Studio moves projected labels on the canvas without moving their DOM portals.
  const visualOrder = () => page.locator('.tm-studio-task-title').evaluateAll(labels =>
    labels.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
      .map(label => label.textContent)
  );
  await expect.poll(visualOrder).toEqual(['Кадр Б', 'Кадр А']);
  await tapStudioControl(page, page.locator('[data-studio-task-menu][aria-label*="Кадр Б"]'));
  await page.getByRole('menuitem', { name: 'Ниже', exact: true }).tap();
  await expect.poll(visualOrder).toEqual(['Кадр А', 'Кадр Б']);
  await page.locator('.tm-task-action-notice').getByRole('button', { name: 'Отменить', exact: true }).tap();
  await expect.poll(visualOrder).toEqual(['Кадр Б', 'Кадр А']);
  await page.getByRole('button', { name: 'Обычный список · все действия' }).press('Enter');
  await expect(page.locator('.tm-task-title-trigger .tm-task-title')).toHaveText(['Кадр Б', 'Кадр А']);
});

test('project rows offer touch controls for active tasks and undo the whole change', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await button('Проекты').tap();
  await button('+ Проект').first().tap();
  const project = page.getByRole('dialog', { name: 'Новый проект' });
  await project.getByLabel('Название', { exact: true }).fill('Съёмка');
  await project.getByRole('button', { name: 'Сохранить' }).tap();
  await page.getByRole('button', { name: /Съёмка/ }).tap();

  for (const title of ['Монтаж', 'Сценарий']) {
    await button('+ Задача').tap();
    const editor = page.getByRole('dialog', { name: 'Новая задача проекта' });
    await editor.getByLabel('Название', { exact: true }).fill(title);
    await editor.getByRole('button', { name: 'Создать' }).tap();
    await expect(editor).toHaveCount(0);
  }
  const titles = page.locator('.tm-project-task-row .tm-task-title');
  await expect(titles).toHaveText(['Сценарий', 'Монтаж']);
  await expect(button('Выше: Сценарий')).toBeDisabled();
  await expect(button('Ниже: Монтаж')).toBeDisabled();
  await button('Выше: Монтаж').tap();
  await expect(titles).toHaveText(['Монтаж', 'Сценарий']);
  await page.locator('.tm-task-action-notice').getByRole('button', { name: 'Отменить', exact: true }).tap();
  await expect(titles).toHaveText(['Сценарий', 'Монтаж']);
});
