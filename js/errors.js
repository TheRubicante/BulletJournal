// Turns a supabase-js auth error into a sentence for the person using the app.
export function describeAuthError(error) {
  if (!error) return '';
  if (!navigator.onLine || error.name === 'AuthRetryableFetchError') {
    return 'No connection. Check the internet connection and try again.';
  }
  switch (error.code) {
    case 'invalid_credentials':
      return 'Email or password is wrong.';
    case 'same_password':
      return 'The new password is the same as the current one.';
    case 'weak_password':
      return 'That password is too weak. Try a longer one.';
    case 'over_request_rate_limit':
      return 'Too many attempts. Wait a few minutes and try again.';
    case 'reauthentication_needed':
      return 'The server wants an email confirmation to change the password, which this app does not support. Ask the admin to turn off "Secure password change" in Supabase.';
    default:
      return error.message || 'Something went wrong. Try again.';
  }
}
