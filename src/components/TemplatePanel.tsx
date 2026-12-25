import { liveQuery } from 'dexie';
import { useEffect, useId, useRef, useState } from 'react';
import type { SavedTemplate, TemplateContent } from '../entities/templates';
import { useLocale } from '../i18n/appLocale';
import { deleteTemplate, DuplicateTemplateName, listTemplates, saveTemplate, TemplateChanged } from '../services/templatesService';
import { showAppConfirm } from './AppDialog';

const COPY = {
  ru: {
    title: 'Шаблоны', select: 'Выберите шаблон', apply: 'Применить', remove: 'Удалить шаблон',
    save: 'Сохранить как шаблон', name: 'Название шаблона', enterTitle: 'Сначала заполните название в форме.',
    task: 'Сохраняются настройки и пункты чеклиста. Срок, проект и выполненная часть не копируются.',
    project: 'Включены все задачи проекта вне архива. В новом проекте они начнутся с нуля и без сроков.',
    count: (count: number) => `Задач в шаблоне — ${count}`,
    replace: 'Заменить заполненные поля данными из шаблона?',
    confirm: (name: string) => `Удалить шаблон «${name}»? Созданные задачи и проекты сохранятся.`,
    saved: 'Шаблон сохранён', removed: 'Шаблон удалён', failed: 'Не удалось изменить шаблоны.',
    duplicate: 'Такое название уже занято. Введите другое название шаблона.',
    stale: 'Шаблон уже изменён или удалён.', unavailable: 'Не удалось загрузить шаблоны.'
  },
  en: {
    title: 'Templates', select: 'Choose a template', apply: 'Apply', remove: 'Delete template',
    save: 'Save as template', name: 'Template name', enterTitle: 'Enter a title in the form first.',
    task: 'Copies settings and checklist items. The original deadline, project and progress are not saved.',
    project: 'Includes all non-archived tasks. New copies start with no progress or deadlines.',
    count: (count: number) => `Tasks in template — ${count}`,
    replace: 'Replace the filled fields with this template?',
    confirm: (name: string) => `Delete “${name}”? Existing tasks and projects will be kept.`,
    saved: 'Template saved', removed: 'Template deleted', failed: 'Could not update templates.',
    duplicate: 'This name is already in use. Enter a different template name.',
    stale: 'The template was changed or removed.', unavailable: 'Could not load templates.'
  }
};

export function TemplatePanel({ kind, title, disabled, read, apply, hasChanges }: {
  kind: TemplateContent['kind'];
  title: string;
  disabled: boolean;
  read: () => TemplateContent | undefined;
  apply?: (template: SavedTemplate) => void;
  hasChanges: () => boolean;
}) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [items, setItems] = useState<SavedTemplate[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [message, setMessage] = useState('');
  const selected = items.find(item => item.id === selectedId) ?? items[0];
  const panelId = useId();
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const subscription = liveQuery(listTemplates).subscribe({
      next: list => setItems(list.filter(item => item.kind === kind)),
      error: () => setMessage(copy.unavailable)
    });
    return () => subscription.unsubscribe();
  }, [open, kind, copy]);

  const run = async (action: 'apply' | 'save' | 'delete') => {
    if (busy || disabled) return;
    setBusy(true);
    setMessage('');
    try {
      if (action === 'save') {
        const content = read();
        if (!content) {
          setOpen(false);
          return;
        }
        const saved = await saveTemplate(name.trim() || title, content);
        setSelectedId(saved.id);
        setName('');
        setMessage(copy.saved);
      } else if (selected && action === 'delete') {
        if (!await showAppConfirm({ message: copy.confirm(selected.name), confirmLabel: copy.remove, tone: 'danger' })) return;
        await deleteTemplate(selected);
        setMessage(copy.removed);
      } else if (selected && apply) {
        if (hasChanges() && !await showAppConfirm({ message: copy.replace, confirmLabel: copy.apply })) return;
        apply(selected);
        setOpen(false);
        toggle.current?.focus();
      }
    } catch (error) {
      setMessage(error instanceof DuplicateTemplateName ? copy.duplicate :
        error instanceof TemplateChanged ? copy.stale : copy.failed);
    } finally {
      setBusy(false);
    }
  };

  return <div className="min-w-0" data-template-panel>
    <button type="button" ref={toggle} className="tm-button tm-button-ghost tm-button-sm"
      aria-expanded={open} aria-controls={panelId} disabled={disabled}
      onClick={() => { setMessage(''); setOpen(!open); }}>
      {copy.title}<span aria-hidden="true" className="ml-2">{open ? '▴' : '▾'}</span>
    </button>
    {open && <div id={panelId} className="tm-panel-soft min-w-0 p-3 mt-2 space-y-2 text-sm">
      {selected && <>
        <label className="block tm-label" htmlFor={panelId + '-item'}>{copy.select}</label>
        <select className="tm-select w-full min-w-0" id={panelId + '-item'} value={selected.id}
          disabled={busy || disabled} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
          {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        {selected.kind === 'project' && <p>{copy.count(selected.tasks.length)}</p>}
        <div className="flex flex-wrap gap-2">
          {apply && <button type="button" className="tm-button tm-button-primary tm-button-sm"
            disabled={busy || disabled} onClick={() => run('apply')}>{copy.apply}</button>}
          <button type="button" className="tm-button tm-button-ghost tm-button-sm"
            disabled={busy || disabled} onClick={() => run('delete')}>{copy.remove}</button>
        </div>
      </>}
      <p className="tm-label">{copy[kind]}</p>
      <label className="block tm-label" htmlFor={panelId + '-name'}>{copy.name}</label>
      <input id={panelId + '-name'} className="tm-input w-full" value={name} placeholder={title.trim()}
        maxLength={120} disabled={busy || disabled} onChange={event => { setName(event.target.value); setMessage(''); }} />
      <button type="button" className="tm-button tm-button-ghost tm-button-sm"
        disabled={!title.trim() || busy || disabled} onClick={() => run('save')}>{copy.save}</button>
      {!title.trim() && <p>{copy.enterTitle}</p>}
      {message && <p role="status">{message}</p>}
    </div>}
  </div>;
}
