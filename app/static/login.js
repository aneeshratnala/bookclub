// Sign in with Google, or, in the sample club on this machine, pick an invented reader.
const next = (() => { const n = new URLSearchParams(location.search).get('next') || '/'; return /^\/(?!\/)/.test(n) ? n : '/'; })();
const note = msg => { $('note').textContent = msg; };

async function signedIn(r) {
  if (r.ok) { location.replace(next); return; }
  let m = 'Sign-in failed.'; try { m = (await r.json()).detail || m; } catch {}
  note(m);
}

async function start() {
  const cfg = await (await fetch('/auth/config')).json();
  if (cfg.try_out.length) {
    $('try').hidden = false;
    $('tryList').innerHTML = cfg.try_out.map(m => `<button class="btn" data-id="${m.id}"><span class="who" style="--c:var(--m${m.color})">${esc(m.name)}</span></button>`).join('');
    $('tryList').onclick = async e => { const b = e.target.closest('button'); if (!b) return;
      signedIn(await fetch('/auth/try', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ member_id:+b.dataset.id }) })); };
  }
  if (!cfg.client_id) {
    if (!cfg.try_out.length) note('Google sign-in isn’t set up on this server yet. See “Accounts” in the README.');
    return;
  }
  if (!cfg.accounts) note('No readers have a sign-in address yet. See “Accounts” in the README.');
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
  s.onerror = () => note('Google’s sign-in button couldn’t load. Check the connection and reload.');
  s.onload = () => {
    google.accounts.id.initialize({ client_id: cfg.client_id, ux_mode: 'popup', auto_select: true,
      callback: async res => signedIn(await fetch('/auth/google', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ credential: res.credential }) })) });
    google.accounts.id.renderButton($('google'), { theme: document.documentElement.dataset.theme === 'dark' ? 'filled_black' : 'outline', size: 'large', shape: 'pill', text: 'signin_with' });
  };
  document.head.append(s);
}
start().catch(() => note('Can’t reach the club’s server.'));
