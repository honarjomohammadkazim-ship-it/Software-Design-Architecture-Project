import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Phone, Mail, Server } from 'lucide-react';
import { Logo, Modal, useToast } from '../components/ui.jsx';
import { api, apiBase, setApiBase, needsServerSetting } from '../lib/api.js';
import { useSession, homeOf } from '../lib/session.jsx';

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}

const GoogleG = () => (<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>);
const FbF = () => (<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#1877F2"/><path fill="#fff" d="M15.1 12.9l.4-2.8h-2.7V8.3c0-.8.4-1.5 1.6-1.5h1.2V4.4s-1.1-.2-2.2-.2c-2.2 0-3.7 1.4-3.7 3.9v2.1H7.3v2.8h2.4V20h3V12.9h2.4z"/></svg>);

export default function Login() {
  const [params] = useSearchParams();
  const [tab, setTab] = useState(params.get('tab') === 'new' ? 'new' : 'phone');
  const { signIn, meta, metaError, reloadMeta } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [devSocial, setDevSocial] = useState(null);
  const [server, setServer] = useState(apiBase());
  const googleBtn = useRef(null);

  const done = (s) => { signIn(s); toast(`Welcome, ${s.user.name.split(' ')[0]}`); nav(homeOf(s.user), { replace: true }); };
  const run = async (fn) => { setErr(''); setBusy(true); try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };

  // Real Google button when GOOGLE_CLIENT_ID is configured on the server
  useEffect(() => {
    if (!meta?.auth.google || !googleBtn.current) return;
    loadScript('https://accounts.google.com/gsi/client').then(() => {
      window.google.accounts.id.initialize({ client_id: meta.auth.googleClientId, callback: (r) => run(async () => done(await api('/auth/google', { method: 'POST', body: { credential: r.credential } }))) });
      window.google.accounts.id.renderButton(googleBtn.current, { theme: 'outline', size: 'large', shape: 'pill', width: 300, text: 'continue_with' });
    }).catch(() => {});
  }, [meta]); // eslint-disable-line react-hooks/exhaustive-deps

  const facebook = () => run(async () => {
    if (!meta?.auth.facebook) return setDevSocial('facebook');
    await loadScript('https://connect.facebook.net/en_US/sdk.js');
    window.FB.init({ appId: meta.auth.facebookAppId, version: 'v19.0' });
    const r = await new Promise((res) => window.FB.login(res, { scope: 'email,public_profile' }));
    if (!r.authResponse) throw new Error('Facebook sign-in was cancelled.');
    done(await api('/auth/facebook', { method: 'POST', body: { accessToken: r.authResponse.accessToken } }));
  });

  return (
    <div style={{ minHeight: '100%', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))' }}>
      <section className="hide-sm" style={{ background: 'var(--ink)', color: '#e8eeeb', padding: '44px clamp(24px, 4vw, 60px)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <Link to="/" className="brand" style={{ padding: 0, color: '#fff' }}><Logo /><div><div className="brand-name">Buy Easy</div><div className="brand-sub" style={{ color: '#9fb0b8' }}>by Global Trade · Guangzhou</div></div></Link>
        <div>
          <p className="display" style={{ fontSize: 'clamp(34px, 4vw, 54px)' }}>Inspected in China. Tracked to your door.</p>
          <p style={{ color: '#9fb0b8', maxWidth: 440, marginTop: 18 }}>One account for buyers, suppliers and every member of the Global Trade team. What you see after signing in depends on your role.</p>
        </div>
        <div className="stamp teal" style={{ alignSelf: 'flex-start', color: '#f4b400', mixBlendMode: 'normal' }}>CHECKED<small>Guangzhou hub · 广州</small></div>
      </section>

      <section style={{ padding: '32px clamp(16px, 5vw, 64px)', display: 'flex', flexDirection: 'column', justifyContent: 'center', maxWidth: 560, width: '100%', margin: '0 auto' }}>
        <Link to="/" className="brand show-sm" style={{ padding: '0 0 20px' }}><Logo /><div className="brand-name">Buy Easy</div></Link>
        <h1>{tab === 'new' ? 'Create your account' : 'Sign in'}</h1>
        <p className="muted" style={{ margin: '6px 0 22px' }}>{tab === 'new' ? 'Buyers and suppliers can register here. Staff accounts are created by the administrator.' : 'Use your phone, email, Google or Facebook.'}</p>

        {(needsServerSetting() || metaError) && (
          <div className="panel panel-pad" style={{ marginBottom: 16 }}>
            <label className="field"><span className="row" style={{ gap: 6 }}><Server size={15} /> Server address</span>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input className="input" value={server} onChange={(e) => setServer(e.target.value)} placeholder="http://192.168.1.20:4000" inputMode="url" />
                <button className="btn" onClick={() => { setApiBase(server); reloadMeta(); }}>Connect</button>
              </div>
            </label>
            {metaError ? <p className="small" style={{ color: 'var(--stamp)', margin: '8px 0 0' }}>{metaError}</p> : meta && <p className="small" style={{ color: 'var(--ok)', margin: '8px 0 0' }}>Connected</p>}
          </div>
        )}

        <div className="stack" style={{ gap: 10 }}>
          {meta?.auth.google ? <div ref={googleBtn} style={{ minHeight: 44 }} /> : <button className="btn btn-block btn-lg" onClick={() => setDevSocial('google')}><GoogleG /> Continue with Google</button>}
          <button className="btn btn-block btn-lg" onClick={facebook} disabled={busy}><FbF /> Continue with Facebook</button>
        </div>
        <div className="row" style={{ margin: '20px 0', gap: 12 }}><div className="divider" style={{ flex: 1 }} /><span className="faint">or</span><div className="divider" style={{ flex: 1 }} /></div>

        <div className="seg" style={{ marginBottom: 18 }} role="tablist">
          {[['phone', 'Phone code'], ['email', 'Password'], ['new', 'New account']].map(([k, l]) => <button key={k} role="tab" aria-pressed={tab === k} onClick={() => { setTab(k); setErr(''); }}>{l}</button>)}
        </div>

        {tab === 'phone' && <OtpForm busy={busy} run={run} done={done} meta={meta} />}
        {tab === 'email' && <PasswordForm busy={busy} run={run} done={done} />}
        {tab === 'new' && <RegisterForm busy={busy} run={run} done={done} meta={meta} />}
        {err && <div className="err-box" style={{ marginTop: 14 }} role="alert">{err}</div>}

      </section>

      {devSocial && <DevSocial provider={devSocial} onClose={() => setDevSocial(null)} run={run} done={done} devAuth={meta?.auth.devAuth} />}
    </div>
  );
}

function OtpForm({ busy, run, done, meta }) {
  const [target, setTarget] = useState('');
  const [sent, setSent] = useState(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const email = target.includes('@');
  return sent ? (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => done(await api('/auth/otp/verify', { method: 'POST', body: { target, code, name: name || undefined } }))); }}>
      <p className="muted" style={{ margin: 0 }}>We sent a 6-digit code to <b>{sent.target}</b>.</p>
      {sent.devCode && <div className="note">No {sent.channel === 'sms' ? 'SMS' : 'email'} provider is set up yet, so the code is shown here and in the server window: <b style={{ fontSize: 17 }}>{sent.devCode}</b></div>}
      <label className="field">Code<input className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus required /></label>
      <label className="field">Your name (first time only)<input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ahmad Karimi" /></label>
      <button className="btn btn-primary btn-lg" disabled={busy || code.length !== 6}>Verify and sign in</button>
      <button type="button" className="btn btn-ghost" onClick={() => { setSent(null); setCode(''); }}>Use a different number</button>
    </form>
  ) : (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => setSent(await api('/auth/otp/request', { method: 'POST', body: { target } }))); }}>
      <label className="field"><span className="row" style={{ gap: 6 }}>{email ? <Mail size={15} /> : <Phone size={15} />} Phone number with country code, or email</span>
        <input className="input" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="+93 70 123 4567" inputMode={email ? 'email' : 'tel'} autoComplete="tel" required />
      </label>
      <button className="btn btn-primary btn-lg" disabled={busy}>Send code</button>
      {meta && <p className="faint" style={{ margin: 0 }}>Codes go out by {meta.auth.sms === 'console' ? 'the server window (development)' : meta.auth.sms} for phones and {meta.auth.email === 'console' ? 'the server window (development)' : meta.auth.email} for email.</p>}
    </form>
  );
}

function PasswordForm({ busy, run, done }) {
  const [identifier, setI] = useState('');
  const [password, setP] = useState('');
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => done(await api('/auth/login', { method: 'POST', body: { identifier, password } }))); }}>
      <label className="field">Email, phone or Buy Easy ID<input className="input" value={identifier} onChange={(e) => setI(e.target.value)} autoComplete="username" required /></label>
      <label className="field">Password<input className="input" type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required /></label>
      <button className="btn btn-primary btn-lg" disabled={busy}>Sign in</button>
    </form>
  );
}

function RegisterForm({ busy, run, done, meta }) {
  const [f, setF] = useState({ role: 'buyer', name: '', email: '', phone: '', password: '', country: 'AF', company: { name: '', provinceId: 1, city: '', kind: 'manufacturer' } });
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setC = (k, v) => setF((x) => ({ ...x, company: { ...x.company, [k]: v } }));
  const countries = [...new Map((meta?.destinations || []).map((d) => [d.country_code, d.country])).entries()];
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      run(async () => done(await api('/auth/register', { method: 'POST', body: { ...f, email: f.email || undefined, phone: f.phone || undefined, company: f.role === 'seller' ? { ...f.company, provinceId: Number(f.company.provinceId) } : undefined } })));
    }}>
      <div className="seg">{[['buyer', 'I want to buy'], ['seller', 'I sell from China']].map(([k, l]) => <button type="button" key={k} aria-pressed={f.role === k} onClick={() => set('role', k)}>{l}</button>)}</div>
      <label className="field">Full name<input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} required autoComplete="name" /></label>
      <div className="grid g2">
        <label className="field">Email<input className="input" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} autoComplete="email" /></label>
        <label className="field">Phone<input className="input" value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+92 300 1234567" autoComplete="tel" /></label>
      </div>
      <label className="field">Password<input className="input" type="password" minLength={8} value={f.password} onChange={(e) => set('password', e.target.value)} required autoComplete="new-password" /><span className="faint">At least 8 characters.</span></label>
      {f.role === 'buyer' ? (
        <label className="field">Country<select className="input" value={f.country} onChange={(e) => set('country', e.target.value)}>{countries.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>
      ) : (
        <div className="panel panel-pad stack" style={{ gap: 12 }}>
          <h3>Your company in China</h3>
          <label className="field">Company name<input className="input" value={f.company.name} onChange={(e) => setC('name', e.target.value)} required /></label>
          <div className="grid g2">
            <label className="field">Province<select className="input" value={f.company.provinceId} onChange={(e) => setC('provinceId', e.target.value)}>{(meta?.provinces || []).map((p) => <option key={p.id} value={p.id}>{p.name} {p.name_zh}</option>)}</select></label>
            <label className="field">City<input className="input" value={f.company.city} onChange={(e) => setC('city', e.target.value)} required /></label>
          </div>
          <label className="field">Type<select className="input" value={f.company.kind} onChange={(e) => setC('kind', e.target.value)}><option value="manufacturer">Manufacturer</option><option value="wholesaler">Wholesaler</option><option value="trading">Trading company</option></select></label>
          <p className="faint" style={{ margin: 0 }}>Your company shows as unverified until our team checks your business licence.</p>
        </div>
      )}
      <button className="btn btn-primary btn-lg" disabled={busy}>Create account</button>
    </form>
  );
}

function DevSocial({ provider, onClose, run, done, devAuth }) {
  const [email, setEmail] = useState('');
  const name = provider === 'google' ? 'Google' : 'Facebook';
  return (
    <Modal title={`${name} sign-in`} onClose={onClose}>
      {devAuth ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { done(await api(`/auth/${provider}`, { method: 'POST', body: { devEmail: email } })); onClose(); }); }}>
          <div className="note">{name} keys are not set on this server yet, so this is a development stand-in. Add {provider === 'google' ? 'GOOGLE_CLIENT_ID' : 'FACEBOOK_APP_ID and FACEBOOK_APP_SECRET'} to <b>server/.env</b> to use the real {name} window.</div>
          <label className="field">{name} email to sign in as<input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          <button className="btn btn-primary">Continue</button>
        </form>
      ) : <p>{name} sign-in is not set up on this server. Ask the administrator to add the {name} app keys.</p>}
    </Modal>
  );
}
