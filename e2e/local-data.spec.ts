import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import type { ExportBundle } from '../src/db/repositories/exportImportRepo';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const taskMenu = (page: Page, title: string) => button(page, `Ещё действия: ${title}`);

async function startTask(page: Page, title: string) {
  await button(page, '+ Задача').click();
  const editor = page.getByRole('dialog', { name: 'Новая задача' });
  await editor.getByLabel('Название', { exact: true }).fill(title);
  await editor.getByLabel('Очередь', { exact: true }).selectOption('today');
  return editor;
}

async function openTaskEditor(page: Page, title: string) {
  await taskMenu(page, title).click();
  await page.getByRole('menuitem', { name: 'Изменить' }).click();
  return page.getByRole('dialog', { name: 'Редактировать задачу' });
}

async function openBackupSettings(page: Page) {
  await button(page, 'Настройки').click();
  await button(page, 'Импорт / экспорт').click();
}

async function downloadBackup(page: Page): Promise<ExportBundle> {
  const downloading = page.waitForEvent('download');
  await button(page, 'Скачать резервную копию').click();
  const file = await (await downloading).path();
  if (!file) throw new Error('The backup download did not complete');
  return JSON.parse(await readFile(file, 'utf8'));
}

async function uploadBackup(page: Page, payload: ExportBundle) {
  const choosing = page.waitForEvent('filechooser');
  await button(page, 'Восстановить резервную копию').click();
  await (await choosing).setFiles({
    name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload))
  });
}

for (const source of ['file', 'snapshot'] as const) {
  test(`a project task draft cannot cross a ${source} restore in another tab`, async ({ page, context }) => {
    await page.goto('/');
    const first = await startTask(page, 'Исходная задача');
    await first.getByRole('button', { name: 'Создать' }).click();
    await expect(taskMenu(page, 'Исходная задача')).toBeVisible();
    const other = await context.newPage();
    await other.goto('/');
    await openBackupSettings(other);
    const original = await downloadBackup(other);
    await button(page, 'Проекты').click();
    await button(page, '+ Проект').first().click();
    const project = page.getByRole('dialog', { name: 'Новый проект' });
    await project.getByLabel('Название', { exact: true }).fill('Проект проверки');
    await project.getByRole('button', { name: 'Сохранить' }).click();
    await page.getByRole('button', { name: /Проект проверки/ }).click();
    const snapshots = other.getByRole('region', { name: 'Локальные снимки' });
    if (source === 'snapshot') {
      // The project survives this restore with the same id. Comparing ids alone would miss it.
      await button(other, 'Создать снимок').click();
      await expect(snapshots.getByRole('article').first()).toContainText('Проектов 1');
    }
    await button(page, '+ Задача').click();
    const editor = page.getByRole('dialog', { name: 'Новая задача проекта' });
    const title = editor.getByLabel('Название', { exact: true });
    await title.fill('Старый черновик');

    if (source === 'file') await uploadBackup(other, original);
    else await snapshots.getByRole('article').first().getByRole('button', { name: 'Восстановить снимок' }).click();
    const confirm = other.getByRole('alertdialog');
    await Promise.all([
      other.waitForEvent('load'),
      confirm.getByRole('button', { name: source === 'file' ? 'Продолжить' : 'Восстановить снимок' }).click()
    ]);
    await editor.getByRole('button', { name: 'Создать' }).click();
    const alert = page.getByRole('dialog').filter({ hasText: 'Данные восстановлены в другой вкладке' });
    await alert.getByRole('button').click();
    await expect(title).toHaveValue('Старый черновик');
    await button(other, 'Импорт / экспорт').click();
    const after = await downloadBackup(other);
    expect(after.tasks).toEqual(original.tasks);
    expect(after.projects).toHaveLength(source === 'file' ? 0 : 1);
    await uploadBackup(other, after);
    await Promise.all([other.waitForEvent('load'), confirm.getByRole('button', { name: 'Продолжить' }).click()]);
    await button(other, 'Импорт / экспорт').click();
    expect((await downloadBackup(other)).tasks).toEqual(original.tasks);
  });
}

test('duplicate note and checklist ids are rejected before the current database changes', async ({ page }) => {
  await page.goto('/');
  const first = await startTask(page, 'Оставить без изменений');
  await first.getByRole('button', { name: 'Создать' }).click();
  await expect(taskMenu(page, 'Оставить без изменений')).toBeVisible();
  await openBackupSettings(page);
  const original = await downloadBackup(page);
  const note = { id: 'note', title: 'Один', summary: '', body: 'Первый', rarity: 'common',
    createdAt: original.meta.exportedAt, updatedAt: original.meta.exportedAt };
  const item = { id: 'item', text: 'Один', order: 0, done: false };
  for (const kind of ['note', 'checklist']) {
    const damaged = structuredClone(original);
    damaged.tasks[0].title = 'Не должно попасть в базу';
    if (kind === 'note') damaged.appMeta.notes = { notes: [note, { ...note, body: 'Второй' }] };
    else damaged.tasks[0].checklist = [item, { ...item, text: 'Два', order: 1 }];
    await uploadBackup(page, damaged);
    const alert = page.getByRole('dialog').filter({ hasText: 'duplicate ' + kind });
    await alert.getByRole('button').click();
    const saved = await downloadBackup(page);
    expect(saved.tasks).toEqual(original.tasks);
    expect(saved.appMeta.notes).toEqual(original.appMeta.notes);
  }
});

test('a clean restore can still roll back to local data damaged by an earlier version', async ({ page }) => {
  await page.goto('/');
  await openBackupSettings(page);
  const clean = await downloadBackup(page);
  // Seed only the fixture's temporary origin. No current editor can create these records.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('taskman');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const tx = db.transaction(['tasks', 'appMeta'], 'readwrite');
      const now = new Date().toISOString();
      const note = { id: 'old', title: 'A', summary: '', rarity: 'common', createdAt: now, updatedAt: now };
      tx.objectStore('appMeta').put({
        key: 'notes', updatedAt: now,
        value: { notes: [{ ...note, body: 'alpha' }, { ...note, body: 'beta' }] }
      });
      tx.objectStore('tasks').add({
        id: 'old-task', title: 'Legacy', projectId: 'orphan', bucket: 'today',
        rarity: 'common', periodicity: 'one-time', createdAt: now, updatedAt: now,
        checklist: [{ id: 'old', text: 'one', done: true, order: 0 }, { id: 'old', text: 'two', done: false, order: 1 }]
      });
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });

  const confirm = page.getByRole('alertdialog');
  await button(page, 'Скачать резервную копию').click();
  await expect(confirm).toContainText('Не найдено проектов — 1');
  await expect(confirm).toContainText('Все тексты сохранятся');
  await confirm.getByRole('button', { name: 'Отмена' }).click();
  await uploadBackup(page, clean);
  await Promise.all([page.waitForEvent('load'), confirm.getByRole('button', { name: 'Продолжить' }).click()]);
  await button(page, 'Импорт / экспорт').click();
  expect((await downloadBackup(page)).tasks).toEqual(clean.tasks);

  const rollback = page.getByRole('article').filter({ hasText: 'Заметок 2' }).first();
  await rollback.getByRole('button', { name: 'Восстановить снимок' }).click();
  await Promise.all([page.waitForEvent('load'), confirm.getByRole('button', { name: 'Восстановить снимок' }).click()]);
  await button(page, 'Импорт / экспорт').click();
  const restored = await downloadBackup(page);
  expect(restored.projects.map(project => project.id)).toEqual(['orphan']);
  expect(restored.tasks[0].projectId).toBe('orphan');
  const steps = restored.tasks[0].checklist!;
  expect(steps.map(item => item.text)).toEqual(['one', 'two']);
  expect(steps[0].id).not.toEqual(steps[1].id);
  const { notes } = restored.appMeta.notes as { notes: { id: string; body: string }[] };
  expect(notes.map(item => item.body)).toEqual(['alpha', 'beta']);
  expect(notes[0].id).not.toEqual(notes[1].id);
});

test('an older backup with a missing project can be repaired explicitly and exported again', async ({ page }) => {
  await page.goto('/');
  const editor = await startTask(page, 'Сохранить связь');
  await editor.getByRole('button', { name: 'Создать' }).click();
  await expect(taskMenu(page, 'Сохранить связь')).toBeVisible();
  await openBackupSettings(page);
  const damaged = await downloadBackup(page);
  damaged.tasks[0].projectId = 'lost-project';
  await uploadBackup(page, damaged);
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('Не найдено проектов — 1');
  await confirm.getByRole('button', { name: 'Отмена' }).click();
  expect((await downloadBackup(page)).projects).toHaveLength(0);
  await uploadBackup(page, damaged);
  await Promise.all([page.waitForEvent('load'), confirm.getByRole('button', { name: 'Продолжить' }).click()]);
  await button(page, 'Импорт / экспорт').click();
  const repaired = await downloadBackup(page);
  expect(repaired.tasks).toEqual(damaged.tasks);
  expect(repaired.projects).toEqual([expect.objectContaining({ id: 'lost-project', status: 'paused' })]);
  await uploadBackup(page, repaired);
  await expect(confirm).not.toContainText('Не найдено проектов');
  await confirm.getByRole('button', { name: 'Отмена' }).click();
});

for (const change of ['edit', 'delete'] as const) {
  test(`saving an old task editor retains the draft after another tab's ${change}`, async ({ page, context }) => {
    const title = 'Тестовая задача';
    const localTitle = 'Правка первой вкладки';
    const otherTitle = 'Правка второй вкладки';
    await page.goto('/');
    const create = await startTask(page, title);
    await create.getByRole('button', { name: 'Создать' }).click();
    const editor = await openTaskEditor(page, title);
    await editor.getByLabel('Название', { exact: true }).fill(localTitle);

    const other = await context.newPage();
    await other.goto('/');
    if (change === 'edit') {
      const otherEditor = await openTaskEditor(other, title);
      await otherEditor.getByLabel('Название', { exact: true }).fill(otherTitle);
      await otherEditor.getByRole('button', { name: 'Сохранить' }).click();
      await expect(taskMenu(other, otherTitle)).toBeVisible();
    } else {
      await taskMenu(other, title).click();
      await other.getByRole('menuitem', { name: 'Удалить' }).click();
      await other.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
      await expect(taskMenu(other, title)).toHaveCount(0);
    }

    await editor.getByRole('button', { name: 'Сохранить' }).click();
    const conflict = page.getByRole('dialog').filter({ hasText: /Задача изменена или удалена/ });
    await expect(conflict).toBeVisible();
    await conflict.getByRole('button').click();
    await expect(editor.getByLabel('Название', { exact: true })).toHaveValue(localTitle);

    await openBackupSettings(other);
    const saved = await downloadBackup(other);
    expect(saved.tasks.map(task => task.title)).toEqual(change === 'edit' ? [otherTitle] : []);
  });
}

test('rejects a fractional quota and restores a legacy zero quota as one', async ({ page }) => {
  await page.goto('/');
  const editor = await startTask(page, 'Тестовая квота');
  await editor.getByRole('button', { name: /^Повтор/ }).click();
  const quota = editor.getByLabel('Квота', { exact: true });
  await quota.fill('0.5');
  await editor.getByRole('button', { name: 'Создать' }).click();
  await expect(quota).toHaveAttribute('aria-invalid', 'true');
  await quota.fill('3');
  await editor.getByLabel('Период квоты').selectOption('month');
  await editor.getByRole('button', { name: 'Создать' }).click();
  await expect(taskMenu(page, 'Тестовая квота')).toBeVisible();

  await openBackupSettings(page);
  const legacyBackup = await downloadBackup(page);
  expect(legacyBackup.tasks).toHaveLength(1);
  const task = legacyBackup.tasks[0];
  expect(task.quota).toEqual({ count: 3, per: 'month' });
  task.quota = { count: 0, per: 'month' };
  task.title = 'Задача из прежней копии';

  const choosing = page.waitForEvent('filechooser');
  await button(page, 'Восстановить резервную копию').click();
  await (await choosing).setFiles({
    name: 'synthetic-legacy.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(legacyBackup))
  });
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText(/квот/i);
  await Promise.all([
    page.waitForEvent('load'),
    confirm.getByRole('button', { name: 'Продолжить' }).click()
  ]);
  await expect(page.locator('[data-nav-tab="settings"]')).toHaveAttribute('aria-current', 'page');
  await page.locator('[data-nav-tab="today"]').click();
  await expect(taskMenu(page, task.title)).toBeVisible();

  await openBackupSettings(page);
  const restored = await downloadBackup(page);
  expect(restored.tasks).toEqual([{ ...task, quota: { count: 1, per: 'month' } }]);
});

test('retains an existing note draft across navigation and reload, then saves it', async ({ page }) => {
  await page.goto('/');
  await button(page, 'Заметки').click();
  await button(page, '+ Новая заметка').click();
  const title = page.getByPlaceholder('Название заметки');
  const body = page.getByPlaceholder('Полный текст заметки');
  await title.fill('Тестовая заметка');
  await body.fill('Исходный текст');
  await button(page, 'Сохранить').click();
  const card = page.locator('.tm-note-card').filter({ hasText: 'Тестовая заметка' });
  await card.getByRole('button', { name: 'Изменить' }).click();
  await body.fill('Несохранённая правка');

  await page.locator('[data-nav-tab="today"]').click();
  await button(page, 'Заметки').click();
  await expect(body).toHaveValue('Несохранённая правка');
  await page.reload();
  await expect(page.locator('[data-nav-tab="notes"]')).toHaveAttribute('aria-current', 'page');
  await expect(title).toHaveValue('Тестовая заметка');
  await expect(body).toHaveValue('Несохранённая правка');
  await button(page, 'Сохранить').click();
  await expect(body).toHaveCount(0);

  await page.reload();
  await button(page, 'Заметки').click();
  await card.getByRole('button', { name: 'Открыть Тестовая заметка' }).click();
  await expect(card.getByText('Несохранённая правка', { exact: true })).toBeVisible();
  await expect(body).toHaveCount(0);
});

test('restores an unfinished new note and cancels it without an empty saved note', async ({ page }) => {
  await page.goto('/');
  await button(page, 'Заметки').click();
  const cards = page.locator('.tm-note-card');
  await expect(cards.first()).toBeVisible();
  const initialCount = await cards.count();
  await button(page, '+ Новая заметка').click();
  await page.getByPlaceholder('Название заметки').fill('Черновик для отмены');
  await page.reload();
  await button(page, 'Заметки').click();
  await expect(page.getByPlaceholder('Название заметки')).toHaveValue('Черновик для отмены');
  await button(page, 'Отмена').click();
  await page.reload();
  await button(page, 'Заметки').click();
  await expect(cards.first()).toBeVisible();
  await expect(page.getByPlaceholder('Название заметки')).toHaveCount(0);
  await expect(cards).toHaveCount(initialCount);
});

test('recovers a draft after closing its tab', async ({ page, context }) => {
  await page.goto('/');
  await button(page, 'Заметки').click();
  await button(page, '+ Новая заметка').click();
  await page.getByPlaceholder('Название заметки').fill('Текст из закрытой вкладки');
  await page.getByPlaceholder('Полный текст заметки').fill('Черновик до закрытия');
  await page.close();

  const reopened = await context.newPage();
  await reopened.goto('/');
  await button(reopened, 'Заметки').click();
  await button(reopened, 'Продолжить черновик · Текст из закрытой вкладки').click();
  await expect(reopened.getByPlaceholder('Полный текст заметки')).toHaveValue('Черновик до закрытия');
  await button(reopened, 'Сохранить').click();
  await expect(reopened.getByPlaceholder('Полный текст заметки')).toHaveCount(0);
  await reopened.reload();
  await button(reopened, 'Заметки').click();
  await expect(button(reopened, 'Открыть Текст из закрытой вкладки')).toBeVisible();
  await expect(reopened.getByRole('button', { name: /^Продолжить черновик/ })).toHaveCount(0);
});
