import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { Logo } from '../ui/Icon.jsx';

export default function LoginPage() {
  const { signIn } = useSession();
  const [params] = useSearchParams();
  const invited = params.get('next')?.includes('share=');
  const [isNew, setIsNew] = useState(Boolean(invited));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const fields = Object.fromEntries(new FormData(e.target));
      signIn(await api(isNew ? '/auth/register' : '/auth/login', 'POST', fields));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <div className="login-board" aria-hidden="true">
        <Logo />
        <h1>Think it through on one board.</h1>
        <div className="demo-note n1">Checkout crashes on old phones</div>
        <div className="demo-note n2">Standup runs over 20 min</div>
        <div className="demo-note n3">Asha: draft the API spec</div>
        <div className="demo-note n4">Loved the pairing sessions</div>
      </div>
      <form className="login-card" onSubmit={submit}>
        <h2>{isNew ? 'Create your account' : 'Sign in to Mirro'}</h2>
        {invited && <p className="hint">You have been invited to a board. {isNew ? 'Create an account' : 'Sign in'} to open it.</p>}
        {isNew && <label>Name<input name="name" required autoComplete="name" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={6} autoComplete={isNew ? 'new-password' : 'current-password'} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>{isNew ? 'Create account' : 'Sign in'}</button>
        <button type="button" className="link" onClick={() => { setIsNew(!isNew); setError(''); }}>
          {isNew ? 'I already have an account' : 'I am new here'}
        </button>
      </form>
    </div>
  );
}
