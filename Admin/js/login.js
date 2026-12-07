// login.js: sign-in page. On success, goes to dashboard.html (common.js boot() takes over from there).
import { sb, $, ROLE_KEY } from './common.js';

const form = $('#form'), msg = $('#msg'), btn = $('#submit');
const email = $('#email'), password = $('#password'), toggle = $('#toggle');

const REASONS = {
  nopr: 'This account has no profile yet. Please contact your Super Admin.',
  off: 'This account is deactivated. Please contact your Super Admin.',
  norole: 'This account has no role assigned. Please contact your Super Admin.',
  notadmin: 'This account does not have the Admin role. Please use the page for your own role.',
  out: 'You have been signed out.',
};

function show(text, info = false) {
  msg.textContent = text;
  msg.classList.toggle('info', info);
  msg.hidden = !text;
}

// Verifies the signed-in user has an active profile and at least one known role.
// Returns a reason code, or '' when everything is fine.
async function check(uid) {
  const { data: prof } = await sb.from('profiles').select('is_active').eq('user_id', uid).maybeSingle();
  if (!prof) return 'nopr';
  if (prof.is_active === false) return 'off';
  const { data: ur } = await sb.from('user_roles').select('role_id').eq('user_id', uid);
  const { data: rl } = ur?.length ? await sb.from('roles').select('assigned_role').in('role_id', ur.map((r) => r.role_id)) : { data: [] };
  const keys = (rl ?? []).map((r) => ROLE_KEY[r.assigned_role]).filter(Boolean);
  if (!keys.length) return 'norole';
  return keys.includes('admin') ? '' : 'notadmin';   // Admin side only
}

async function init() {
  const reason = new URLSearchParams(location.search).get('r');
  if (reason && REASONS[reason]) show(REASONS[reason], reason === 'out');

  // already signed in with a valid account: skip the form
  const { data: { session } } = await sb.auth.getSession();
  if (session) {
    const bad = await check(session.user.id);
    if (!bad) return location.replace('dashboard.html');
    await sb.auth.signOut();
    show(REASONS[bad]);
  }
}

toggle.addEventListener('click', () => {
  const on = password.type === 'password';
  password.type = on ? 'text' : 'password';
  toggle.setAttribute('aria-pressed', String(on));
  toggle.setAttribute('aria-label', on ? 'Hide password' : 'Show password');
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  show('');
  if (!email.value.trim() || !password.value) return show('Enter your email and password.');

  btn.disabled = true; btn.textContent = 'Signing in…';
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
    if (error) {
      show(/invalid login/i.test(error.message) ? 'Incorrect email or password.' : error.message);
      return;
    }
    const bad = await check(data.user.id);
    if (bad) {
      await sb.auth.signOut();
      show(REASONS[bad]);
      return;
    }
    location.replace('dashboard.html');
  } catch (err) {
    show('Could not reach the server. Check your connection and try again.');
  } finally {
    btn.disabled = false; btn.textContent = 'Sign in';
  }
});

init();
