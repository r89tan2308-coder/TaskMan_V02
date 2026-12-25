import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './fixtures';

test.use({ viewport: { width: 360, height: 740 }, timezoneId: 'Europe/Moscow' });

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });

async function saveTemplate(dialog: Locator, name: string) {
  await button(dialog, 'Шаблоны').click();
  await dialog.getByLabel('Название шаблона').fill(name);
  await button(dialog, 'Сохранить как шаблон').click();
  await expect(dialog.getByText('Шаблон сохранён')).toBeVisible();
  await button(dialog, 'Отмена').click();
  await expect(dialog).toHaveCount(0);
}

async function applyTemplate(dialog: Locator, name: string) {
  await button(dialog, 'Шаблоны').click();
  await dialog.getByLabel('Выберите шаблон').selectOption({ label: name });
  await button(dialog, 'Применить').click();
}

test('a task template survives reload, clears checks and can be removed without losing its copy', async ({ page }) => {
  await page.goto('/');
  const editor = page.getByRole('dialog', { name: 'Новая задача' });
  const title = editor.getByLabel('Название', { exact: true });
  const queue = editor.getByLabel('Очередь', { exact: true });
  const checklist = editor.locator('.tm-editor-checklist-row');
  await button(page, '+ Задача').click();
  await title.fill('Проверка выпуска');
  await queue.selectOption('next');
  await editor.getByRole('button', { name: /^Чеклист/ }).click();
  const input = editor.getByLabel('Новые пункты, по одному на строку');
  await input.fill('Проверить');
  await button(editor, 'Добавить').click();
  await checklist.getByRole('checkbox').check();
  await input.fill('Опубликовать');
  await saveTemplate(editor, 'Выпуск');

  await page.reload();
  await button(page, '+ Задача').click();
  await applyTemplate(editor, 'Выпуск');
  await expect(title).toHaveValue('Проверка выпуска');
  await expect(queue).toHaveValue('next');
  await expect(checklist).toHaveCount(2);
  await expect(checklist.first().getByRole('checkbox')).not.toBeChecked();
  await expect(checklist.last().getByRole('textbox')).toHaveValue('Опубликовать');
  await button(editor, 'Создать').click();
  await expect(editor).toHaveCount(0);

  await button(page, '+ Задача').click();
  await button(editor, 'Шаблоны').click();
  await button(editor, 'Удалить шаблон').click();
  await button(page.getByRole('alertdialog'), 'Удалить шаблон').click();
  await expect(editor.getByText('Шаблон удалён')).toBeVisible();
  await expect(editor.getByLabel('Выберите шаблон')).toHaveCount(0);
  await button(editor, 'Отмена').click();
  await page.locator('.tm-queue-tab').filter({ hasText: 'Далее' }).click();
  await expect(page.locator('.tm-task-title-trigger .tm-task-title')).toHaveText(['Проверка выпуска']);
});

test('a project template copies its tasks in order into an independent project', async ({ page }) => {
  await page.goto('/');
  await button(page, 'Проекты').click();
  const project = page.getByRole('dialog', { name: 'Новый проект' });
  const title = project.getByLabel('Название', { exact: true });
  const tasks = page.locator('.tm-project-task-row .tm-task-title');
  await button(page, '+ Проект').first().click();
  await title.fill('Первый выпуск');
  await button(project, 'Сохранить').click();
  await page.getByRole('button', { name: /Первый выпуск/ }).click();
  for (const task of ['Монтаж', 'Сценарий']) {
    await button(page, '+ Задача').click();
    const editor = page.getByRole('dialog', { name: 'Новая задача проекта' });
    await editor.getByLabel('Название', { exact: true }).fill(task);
    await button(editor, 'Создать').click();
    await expect(editor).toHaveCount(0);
  }
  await button(page, 'Изменить проект').click();
  await saveTemplate(page.getByRole('dialog', { name: 'Редактировать проект' }), 'Съёмка');
  await button(page, '← Проекты').click();
  await button(page, '+ Проект').first().click();
  await applyTemplate(project, 'Съёмка');
  await expect(title).toHaveValue('Первый выпуск');
  await expect(project.getByRole('listitem')).toHaveText(['Сценарий', 'Монтаж']);
  await title.fill('Второй выпуск');
  await button(project, 'Сохранить').click();
  await page.getByRole('button', { name: /Второй выпуск/ }).click();
  await expect(tasks).toHaveText(['Сценарий', 'Монтаж']);
  await button(page, 'Выше: Монтаж').click();
  await expect(tasks).toHaveText(['Монтаж', 'Сценарий']);
  await button(page, '← Проекты').click();
  await page.getByRole('button', { name: /Первый выпуск/ }).click();
  await expect(tasks).toHaveText(['Сценарий', 'Монтаж']);
});

test('simultaneous saves in two tabs keep both templates and protect an open draft', async ({ page, context }) => {
  await page.goto('/');
  const other = await context.newPage();
  await other.goto('/');
  const [first, second] = await Promise.all([page, other].map(async (tab, index) => {
    await button(tab, '+ Задача').click();
    const editor = tab.getByRole('dialog', { name: 'Новая задача' });
    await editor.getByLabel('Название', { exact: true }).fill(index === 0 ? 'Первый' : 'Второй');
    await button(editor, 'Шаблоны').click();
    return editor;
  }));
  await Promise.all([first, second].map(async editor => {
    await button(editor, 'Сохранить как шаблон').click();
    await expect(editor.getByText('Шаблон сохранён')).toBeVisible();
    await expect(editor.getByLabel('Выберите шаблон').locator('option')).toHaveCount(2);
  }));
  await first.getByLabel('Выберите шаблон').selectOption({ label: 'Второй' });
  await button(first, 'Применить').click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(first.getByLabel('Название', { exact: true })).toHaveValue('Первый');
  await button(first, 'Применить').click();
  await button(confirm, 'Применить').click();
  await expect(first.getByLabel('Название', { exact: true })).toHaveValue('Второй');
});

test('a template keeps both the weekly planner deadline and a manually chosen replacement', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-05-06T12:00:00+03:00'));
  await page.goto('/');
  const editor = page.getByRole('dialog', { name: 'Новая задача' });
  const deadline = editor.getByLabel('Срок', { exact: true });
  await button(page, '+ Задача').click();
  await editor.getByLabel('Название', { exact: true }).fill('Встреча');
  await editor.getByRole('button', { name: /^Срок/ }).click();
  await deadline.fill('2026-05-07T12:30');
  await saveTemplate(editor, 'Еженедельная встреча');

  await page.locator('[data-nav-tab="progress"]').click();
  await page.locator('[data-progress-tab="analytics"]').click();
  await button(page, 'Запланировать задачу на следующую неделю').click();
  await applyTemplate(editor, 'Еженедельная встреча');
  await expect(deadline).toHaveValue('2026-05-11T18:00');
  await deadline.fill('2026-05-12T15:15');
  await applyTemplate(editor, 'Еженедельная встреча');
  await button(page.getByRole('alertdialog'), 'Применить').click();
  await expect(deadline).toHaveValue('2026-05-12T15:15');
  await button(editor, 'Создать').click();
  await expect(editor).toHaveCount(0);
  const plan = page.getByRole('list', { name: 'Сроки следующей недели' });
  await expect(plan).toContainText('Встреча');
  await expect(plan.locator('time')).toHaveAttribute('datetime', '2026-05-12T12:15:00.000Z');
});
