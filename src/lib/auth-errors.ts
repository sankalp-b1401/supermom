/** Turns Cognito / Amplify errors into short, friendly messages for toasts and form errors. */
export function authErrorMessage(err: unknown): string {
  const name = (err as { name?: string })?.name ?? '';
  const message = (err as { message?: string })?.message ?? '';
  switch (name) {
    case 'UsernameExistsException':
      return 'An account with this email already exists. Try signing in.';
    case 'UserNotFoundException':
    case 'NotAuthorizedException':
      return message.includes('disabled') ? 'This account is disabled.' : 'Wrong email or password.';
    case 'CodeMismatchException':
      return "That code doesn't match. Check the email and try again.";
    case 'ExpiredCodeException':
      return 'That code has expired. Tap "Resend code".';
    case 'InvalidPasswordException':
      return 'Password needs 8+ characters with upper and lower case, a number and a symbol.';
    case 'LimitExceededException':
    case 'TooManyRequestsException':
      return 'Too many attempts. Wait a minute and try again.';
    case 'UserCancelledException':
      return 'Sign-in was cancelled.';
    case 'NetworkError':
      return "Couldn't reach the server. Check your connection.";
    case 'UserAlreadyAuthenticatedException':
      return 'You are already signed in.';
    default:
      return message || 'Something went wrong. Please try again.';
  }
}

export const PASSWORD_HINT = 'Use 8+ characters with upper and lowercase letters, a number and a symbol.';

export function validEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function validPassword(pw: string) {
  return pw.length >= 8 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw) && /[^A-Za-z0-9]/.test(pw);
}
