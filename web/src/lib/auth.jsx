import { createContext, useContext } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post } from './api';

const Ctx = createContext({ user: null, loading: true, refresh: async () => {}, logout: async () => {} });

// The backend can take up to a minute to answer when it has been asleep (free hosting).
// So we keep a copy of the signed-in user in this browser and show the pages straight away,
// while the real check (/auth/me) runs in the background. The copy is only for display:
// the server still checks the session cookie on every request, and if the check says
// "not signed in", the copy is dropped and the person goes to the sign-in page.
const USER_KEY = 'vc-user';
const readCachedUser = () => {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null');
  } catch {
    return null;
  }
};
const cacheUser = (user) => {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    // Private mode or storage blocked: pages just wait for the server instead.
  }
};

export function AuthProvider({ children }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        const user = (await get('/auth/me')).user ?? null;
        cacheUser(user);
        return user;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          cacheUser(null);
          return null;
        }
        throw e;
      }
    },
    staleTime: 60_000,
  });
  const cached = me.data === undefined ? readCachedUser() : null;
  const value = {
    user: me.data ?? cached ?? null,
    // Still waiting for the first answer and nothing saved from last time.
    loading: me.isPending && !cached,
    refresh: async () => {
      await qc.invalidateQueries({ queryKey: ['me'] });
    },
    logout: async () => {
      await post('/auth/logout');
      cacheUser(null);
      qc.clear();
      qc.setQueryData(['me'], null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
