import { el } from '../dom.js';
import { db } from '../supabase-client.js';
import { isNetworkError } from '../data.js';
import { fetchEverything, buildBackup, buildCsv, buildText, summary } from '../export.js';
import { prefersShare, shareFile, downloadFile } from '../save-file.js';

const FORMATS = [
  {
    title: 'Backup (JSON)',
    description: 'The complete backup: every day and template, ready to restore later. Keep this one safe.',
    build: buildBackup,
    isBackup: true, // only this format updates "Last backup"
  },
  {
    title: 'Spreadsheet (CSV)',
    description: 'One row per day, for Google Sheets or Excel.',
    build: buildCsv,
  },
  {
    title: 'Readable text (TXT)',
    description: 'Every day in date order, for reading in any notes app. Not a backup.',
    build: buildText,
  },
];

// onBackup is called after a JSON backup has been recorded, so "Last backup" elsewhere can refresh.
export function openExport(user, { onBackup } = {}) {
  const lastBackup = el('p', { class: 'last-backup' }, 'Last backup: checking…');
  const result = el('div', { class: 'export-result', role: 'status' });
  const optionButtons = FORMATS.map((format) => el('button', {
    type: 'button', class: 'export-option', onclick: () => prepare(format),
  }, el('strong', {}, format.title), el('span', {}, format.description)));

  const dialog = el('dialog', { class: 'dialog', 'aria-labelledby': 'export-title', onclose: () => dialog.remove() },
    el('h2', { id: 'export-title' }, 'Export'),
    lastBackup,
    el('div', { class: 'export-options' }, optionButtons),
    result,
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'secondary', onclick: () => dialog.close() }, 'Close')),
  );
  document.body.append(dialog);
  dialog.showModal();
  loadLastBackup();

  async function loadLastBackup() {
    const { data, error } = await db.from('user_settings').select('last_backup_at').maybeSingle();
    if (error) {
      lastBackup.textContent = isNetworkError(error) ? 'Last backup: unknown (no connection)' : 'Last backup: unknown';
      return;
    }
    showLastBackup(data?.last_backup_at);
  }

  function showLastBackup(at) {
    lastBackup.textContent = at
      ? `Last backup: ${new Date(at).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })}`
      : 'Last backup: never';
  }

  async function prepare(format) {
    setBusy(true);
    result.replaceChildren(el('p', {}, `Preparing ${format.title}…`));
    let data;
    let file;
    try {
      data = await fetchEverything();
      file = format.build(user, data);
    } catch (error) {
      result.replaceChildren(el('p', { class: 'form-message' },
        isNetworkError(error) ? 'Not exported: no connection.' : `Not exported: ${error.message}`));
      setBusy(false);
      return;
    }
    const counts = summary(data);

    if (prefersShare(file)) {
      // Sharing must start from a tap, and the tap that started the export has expired
      // during the fetch, so ask for one more.
      result.replaceChildren(
        el('p', {}, `Ready: ${counts}.`),
        el('button', { type: 'button', class: 'primary', onclick: () => share(format, file, counts) }, 'Save or share…'),
      );
    } else {
      downloadFile(file);
      result.replaceChildren(el('p', {}, `Downloaded ${file.name}: ${counts}.`));
      if (format.isBackup) await recordBackup();
    }
    setBusy(false);
  }

  async function share(format, file, counts) {
    let saved;
    try {
      saved = await shareFile(file);
    } catch {
      downloadFile(file); // the share sheet failed: fall back to a download
      saved = true;
    }
    if (!saved) {
      result.replaceChildren(
        el('p', {}, `Not saved: sharing was cancelled. Ready: ${counts}.`),
        el('button', { type: 'button', class: 'primary', onclick: () => share(format, file, counts) }, 'Save or share…'),
      );
      return;
    }
    result.replaceChildren(el('p', {}, `Saved ${file.name}: ${counts}.`));
    if (format.isBackup) await recordBackup();
  }

  // A browser can't confirm the file reached storage, so this records that it was handed over.
  async function recordBackup() {
    const { data, error } = await db.rpc('record_backup');
    if (error) {
      result.append(el('p', { class: 'form-message' }, 'The backup was saved, but "Last backup" couldn\'t be updated'
        + (isNetworkError(error) ? ': no connection.' : `: ${error.message}`)));
      return;
    }
    showLastBackup(data);
    onBackup?.();
  }

  function setBusy(busy) {
    for (const button of optionButtons) button.disabled = busy;
  }
}
