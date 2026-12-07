import { el } from '../dom.js';
import { db } from '../supabase-client.js';
import { describeAuthError } from '../errors.js';

export function renderLogin(root) {
  const email = el('input', {
    type: 'email', name: 'email', autocomplete: 'username', required: true,
    autocapitalize: 'none', spellcheck: 'false',
  });
  const password = el('input', {
    type: 'password', name: 'password', autocomplete: 'current-password', required: true,
  });
  const message = el('p', { class: 'form-message', role: 'alert' });
  const submit = el('button', { type: 'submit', class: 'primary' }, 'Sign in');

  const form = el('form', { class: 'card', onsubmit: onSubmit },
    el('h1', {}, 'BulletJournal'),
    el('label', {}, 'Email', email),
    el('label', {}, 'Password', password),
    message,
    submit,
  );
  root.append(el('main', { class: 'login' }, form));

  async function onSubmit(event) {
    event.preventDefault();
    message.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Signing in…';
    const { error } = await db.auth.signInWithPassword({
      email: email.value.trim(),
      password: password.value,
    });
    if (error) {
      message.textContent = describeAuthError(error);
      submit.disabled = false;
      submit.textContent = 'Sign in';
      password.select();
    }
    // On success main.js sees the new session and swaps the view.
  }
}
