import { el } from '../dom.js';
import { db } from '../supabase-client.js';
import { describeAuthError } from '../errors.js';

const MIN_LENGTH = 8;

export function openChangePassword(user) {
  // The hidden username field lets password managers file the new password under the right login.
  const username = el('input', {
    type: 'email', name: 'username', autocomplete: 'username', value: user.email, readonly: true, hidden: true,
  });
  const current = el('input', { type: 'password', name: 'current', autocomplete: 'current-password', required: true });
  const next = el('input', {
    type: 'password', name: 'new', autocomplete: 'new-password', required: true, minlength: MIN_LENGTH,
  });
  const confirm = el('input', {
    type: 'password', name: 'confirm', autocomplete: 'new-password', required: true, minlength: MIN_LENGTH,
  });
  const message = el('p', { class: 'form-message', role: 'alert' });
  const submit = el('button', { type: 'submit', class: 'primary' }, 'Change password');
  const cancel = el('button', { type: 'button', class: 'secondary', onclick: () => dialog.close() }, 'Cancel');

  const form = el('form', { onsubmit: onSubmit },
    el('h2', { id: 'change-password-title' }, 'Change password'),
    username,
    el('label', {}, 'Current password', current),
    el('label', {}, `New password (at least ${MIN_LENGTH} characters)`, next),
    el('label', {}, 'New password again', confirm),
    message,
    el('div', { class: 'actions' }, cancel, submit),
  );
  const dialog = el('dialog', {
    class: 'dialog', 'aria-labelledby': 'change-password-title', onclose: () => dialog.remove(),
  }, form);

  document.body.append(dialog);
  dialog.showModal();
  current.focus();

  async function onSubmit(event) {
    event.preventDefault();
    message.textContent = '';
    if (next.value.length < MIN_LENGTH) return fail(`The new password needs at least ${MIN_LENGTH} characters.`);
    if (next.value !== confirm.value) return fail("The new passwords don't match.");

    setBusy(true, 'Checking…');
    // Supabase doesn't ask for the current password, so check it by signing in again.
    const check = await db.auth.signInWithPassword({ email: user.email, password: current.value });
    if (check.error) {
      setBusy(false);
      return fail(check.error.code === 'invalid_credentials'
        ? 'The current password is wrong.'
        : describeAuthError(check.error));
    }

    setBusy(true, 'Saving…');
    const { error } = await db.auth.updateUser({ password: next.value });
    if (error) {
      setBusy(false);
      return fail(describeAuthError(error));
    }

    form.replaceChildren(
      el('h2', { id: 'change-password-title' }, 'Password changed'),
      el('p', {}, 'Use the new password next time you sign in, on every device.'),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'primary', onclick: () => dialog.close() }, 'Done')),
    );
    form.querySelector('button').focus();
  }

  function fail(text) {
    message.textContent = text;
  }

  function setBusy(busy, label) {
    for (const control of form.elements) control.disabled = busy;
    submit.textContent = busy ? label : 'Change password';
  }
}
