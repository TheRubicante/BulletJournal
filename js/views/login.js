import { el } from '../dom.js';
import { db } from '../supabase-client.js';
import { describeAuthError } from '../errors.js';
import { getRememberedEmail, rememberEmail, forgetEmail } from '../remembered-email.js';

export function renderLogin(root) {
  const remembered = getRememberedEmail();
  const email = el('input', {
    type: 'email', name: 'email', autocomplete: 'username', required: true,
    autocapitalize: 'none', spellcheck: 'false', value: remembered || null,
  });
  const forget = el('div', { class: 'field-extra', hidden: !remembered },
    el('button', { type: 'button', class: 'link', onclick: onForget }, 'Forget this email on this device'));
  const password = el('input', {
    type: 'password', name: 'password', autocomplete: 'current-password', required: true,
  });
  const message = el('p', { class: 'form-message', role: 'alert' });
  const submit = el('button', { type: 'submit', class: 'primary' }, 'Sign in');

  const form = el('form', { class: 'card', onsubmit: onSubmit },
    el('h1', {}, 'BulletJournal'),
    el('label', {}, 'Email', email),
    forget,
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
    const address = email.value.trim();
    const { error } = await db.auth.signInWithPassword({ email: address, password: password.value });
    if (error) {
      message.textContent = describeAuthError(error);
      submit.disabled = false;
      submit.textContent = 'Sign in';
      password.select();
      return;
    }
    rememberEmail(address);
    // main.js sees the new session and swaps the view.
  }

  function onForget() {
    forgetEmail();
    email.value = '';
    forget.hidden = true;
    email.focus();
  }
}
