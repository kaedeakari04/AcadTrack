// login.js: sign-in page. On success, goes to the role's landing page: dashboard.html, or learner-search.html for Academic Staff.
import { sb, $, ROLE_KEY, PRIORITY, landing, logAuth } from './common.js';

const form = $('#form'), msg = $('#msg'), btn = $('#submit');
const email = $('#email'), password = $('#password'), toggle = $('#toggle');

const REASONS = {
  nopr: 'This account has no profile yet. Please contact your Super Admin.',
  off: 'This account is deactivated. Please contact your Super Admin.',
  norole: 'This account has no role assigned. Please contact your Super Admin.',
  out: 'You have been signed out.',
};

function show(text, info = false) {
  msg.textContent = text;
  msg.classList.toggle('info', info);
  msg.hidden = !text;
}

// Verifies the signed-in user has an active profile and at least one known role.
// Returns { bad, role }: bad is a reason code ('' when fine), role is the account's single role key.
async function check(uid) {
  const { data: prof } = await sb.from('profiles').select('is_active').eq('user_id', uid).maybeSingle();
  if (!prof) return { bad: 'nopr' };
  if (prof.is_active === false) return { bad: 'off' };
  const { data: ur } = await sb.from('user_roles').select('role_id').eq('user_id', uid);
  const { data: rl } = ur?.length ? await sb.from('roles').select('assigned_role').in('role_id', ur.map((r) => r.role_id)) : { data: [] };
  const keys = (rl ?? []).map((r) => ROLE_KEY[r.assigned_role]);
  const role = PRIORITY.find((k) => keys.includes(k));
  return role ? { bad: '', role } : { bad: 'norole' };
}

async function init() {
  const reason = new URLSearchParams(location.search).get('r');
  if (reason && REASONS[reason]) show(REASONS[reason], reason === 'out');
  if (reason === 'out') { await sb.auth.signOut({ scope: 'local' }); return; }
  // already signed in with a valid account: skip the form
  const { data: { session } } = await sb.auth.getSession();
  if (session) {
    const { bad, role } = await check(session.user.id);
    if (!bad) return location.replace(landing(role));
    await sb.auth.signOut();
    show(REASONS[bad]);
  }
}

// Photo slideshow behind the brand panel. Photos are managed in Settings > Login Slideshow.
async function loadSlides() {
  const panel = document.querySelector('.panel'), box = $('#slides');
  if (!panel || !box || !panel.offsetParent) return;   // no panel on small screens
  const { data, error } = await sb.from('login_slides').select('image_path').eq('is_active', true).order('sort_order').order('slide_id');
  if (error || !data?.length) return;
  const urls = data.map((r) => sb.storage.from('login-slides').getPublicUrl(r.image_path).data.publicUrl);
  urls.forEach((u) => { new Image().src = u; });
  box.innerHTML = urls.map((u) => `<div class="slide" style='background-image:url("${u}")'></div>`).join('');
  const slides = [...box.children];
  slides[0].classList.add('on');
  panel.classList.add('has-slides');
  if (slides.length < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let i = 0;
  setInterval(() => { slides[i].classList.remove('on'); i = (i + 1) % slides.length; slides[i].classList.add('on'); }, 6000);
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
    const { bad, role } = await check(data.user.id);
    if (bad) {
      await logAuth('LOGIN_BLOCKED', data.user.id, { reason: bad });
      await sb.auth.signOut();
      show(REASONS[bad]);
      return;
    }
    await logAuth('LOGIN', data.user.id);
    location.replace(landing(role));
  } catch (err) {
    show('Could not reach the server. Check your connection and try again.');
  } finally {
    btn.disabled = false; btn.textContent = 'Sign in';
  }
});

loadSlides().catch(() => {});
init();