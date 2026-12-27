import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom';
import { api, clearSession, getToken, getUser, saveSession } from './api.js';
import LoginPage from './pages/LoginPage.jsx';
import Dashboard from './pages/Dashboard.jsx';

const BoardPage = lazy(() => import('./pages/BoardPage.jsx'));

// useSession() -> { user, signIn(session), signOut() }
const Session = createContext(null);
export const useSession = () => useContext(Session);

export function Loading({ children = 'Loading…' }) {
  return <div className="full-page"><div className="spinner" />{children}</div>;
}

// Automated tests open /board/<id>?token=<jwt>. Only works on a server that
// runs with EVAL_MODE, so nobody can send you a link that swaps your account.
async function signInFromUrl() {
  const url = new URL(location.href);
  const token = url.searchParams.get('token');
  if (!token) return;
  url.searchParams.delete('token'); // do not leave it in the address bar
  history.replaceState(null, '', url);
  if (!(await api('/health')).eval) return;
  const response = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  if (response.ok) saveSession({ token, user: (await response.json()).user }, sessionStorage);
}

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        await signInFromUrl();
        if (getToken()) setUser((await api('/auth/me')).user);
      } catch (err) {
        if (err.offline) setUser(getUser()); // offline: trust the saved session, the server checks later
        else clearSession();
      }
      setReady(true);
    })();
  }, []);

  if (!ready) return <Loading />;
  const session = {
    user,
    signIn(data) { saveSession(data); setUser(data.user); },
    signOut() { clearSession(); setUser(null); },
  };
  return (
    <Session.Provider value={session}>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={user ? <AfterLogin /> : <LoginPage />} />
          <Route path="/app" element={<Private><Dashboard /></Private>} />
          <Route path="/board/:boardId" element={<Private><BoardPage /></Private>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Session.Provider>
  );
}

// After signing in, continue to the page (for example a share link) you came for.
function AfterLogin() {
  const [params] = useSearchParams();
  const next = params.get('next') || '';
  return <Navigate to={/^\/board\//.test(next) ? next : '/app'} replace />;
}

function Private({ children }) {
  const { user } = useSession();
  const { pathname, search } = useLocation();
  return user ? children : <Navigate to={`/?next=${encodeURIComponent(pathname + search)}`} replace />;
}
