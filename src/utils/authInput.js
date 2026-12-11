// Checks the data that users send to /api/auth/signup and /api/auth/login.
// These functions only look at their input and return a result (no database),
// so they are easy to unit-test.

// Only VIT student mail addresses can sign up, e.g. firstname.lastname2024@vitstudent.ac.in
const VIT_EMAIL_PATTERN = /^[a-z0-9._%+-]+@vitstudent\.ac\.in$/;
const MAX_EMAIL_LENGTH = 100;
const MIN_NAME_LENGTH = 2;
const MAX_NAME_LENGTH = 60;
const MIN_PASSWORD_LENGTH = 8;
// bcrypt only uses the first 72 bytes of a password, so longer ones are refused
const MAX_PASSWORD_BYTES = 72;

export function cleanEmail(email) {
  if (typeof email !== 'string') {
    return '';
  }
  return email.trim().toLowerCase();
}

export function isVitStudentEmail(email) {
  if (email.length > MAX_EMAIL_LENGTH) {
    return false;
  }
  return VIT_EMAIL_PATTERN.test(email);
}

// Returns { error, name, email, password }. error is '' when everything is fine.
// Any other field in the body (for example role) is ignored on purpose.
export function checkSignupInput(body) {
  const input = body || {};
  const result = { error: '', name: '', email: '', password: '' };

  if (typeof input.name !== 'string') {
    result.error = 'Name is required';
    return result;
  }
  // Trim the ends and turn runs of spaces into one space
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (name.length < MIN_NAME_LENGTH || name.length > MAX_NAME_LENGTH) {
    result.error = 'Name must be ' + MIN_NAME_LENGTH + ' to ' + MAX_NAME_LENGTH + ' characters';
    return result;
  }

  const email = cleanEmail(input.email);
  if (!isVitStudentEmail(email)) {
    result.error = 'Use your VIT student email (ending in @vitstudent.ac.in)';
    return result;
  }

  if (typeof input.password !== 'string' || input.password.length < MIN_PASSWORD_LENGTH) {
    result.error = 'Password must be at least ' + MIN_PASSWORD_LENGTH + ' characters';
    return result;
  }
  if (Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES) {
    result.error = 'Password is too long (maximum ' + MAX_PASSWORD_BYTES + ' bytes)';
    return result;
  }

  result.name = name;
  result.email = email;
  result.password = input.password;
  return result;
}

// Returns { error, email, password }. Login does not check the email format:
// a wrong email simply fails with "Invalid email or password".
export function checkLoginInput(body) {
  const input = body || {};
  const result = { error: '', email: '', password: '' };

  const email = cleanEmail(input.email);
  if (email === '' || typeof input.password !== 'string' || input.password === '') {
    result.error = 'Email and password are required';
    return result;
  }

  result.email = email;
  result.password = input.password;
  return result;
}
