import { useCallback, useEffect, useState } from 'react';

export interface AuthState {
  loading: boolean;
  setupRequired: boolean;
  configuredSource: 'env' | 'claimed' | 'none';
  authenticated: boolean;
  username: string | null;
  token: string | null;
  error: string | null;
  submitting: boolean;
}

export function useAuth() {
  // Never store tokens in localStorage/sessionStorage; session survives reloads via HttpOnly cookie.
  const [token, setToken] = useState<string | null>(null);
  const [cookieAuthenticated, setCookieAuthenticated] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [configuredSource, setConfiguredSource] = useState<'env' | 'claimed' | 'none'>('none');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkStatus = useCallback(async (activeToken: string | null) => {
    try {
      const headers: Record<string, string> = {};
      if (activeToken) headers.Authorization = `Bearer ${activeToken}`;
      const res = await fetch('/api/auth/status', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers,
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        setupRequired: boolean;
        configuredSource: 'env' | 'claimed' | 'none';
        authenticated: boolean;
        usernameHint: string | null;
      };
      setSetupRequired(Boolean(data.setupRequired));
      setConfiguredSource(data.configuredSource);
      if (data.authenticated) {
        setCookieAuthenticated(true);
        if (data.usernameHint) setUsername(data.usernameHint);
      } else {
        setCookieAuthenticated(false);
        if (activeToken) {
          setToken(null);
          setUsername(null);
        }
      }
    } catch {
      // Transient check glitch
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkStatus(null);
  }, [checkStatus]);

  const handleUnauthorized = useCallback(() => {
    setToken(null);
    setCookieAuthenticated(false);
    setUsername(null);
    setError('Сессия истекла — войдите снова.');
    void checkStatus(null);
  }, [checkStatus]);

  const setupOwner = useCallback(async (nextUsername: string, password: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: nextUsername, password }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        username?: string;
        configuredSource?: 'env' | 'claimed';
        error?: string;
      };
      if (!res.ok || !data.token) {
        setError(data.error || 'Не удалось создать аккаунт владельца.');
        return false;
      }
      setToken(data.token);
      setCookieAuthenticated(true);
      setUsername(data.username ?? nextUsername);
      setSetupRequired(false);
      setConfiguredSource(data.configuredSource ?? 'claimed');
      return true;
    } catch {
      setError('Ошибка связи с сервером.');
      return false;
    } finally {
      setSubmitting(false);
    }
  }, []);

  const login = useCallback(async (nextUsername: string, password: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: nextUsername, password }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        username?: string;
        configuredSource?: 'env' | 'claimed';
        error?: string;
      };
      if (!res.ok || !data.token) {
        setError(data.error || 'Неверный ник или пароль.');
        return false;
      }
      setToken(data.token);
      setCookieAuthenticated(true);
      setUsername(data.username ?? nextUsername);
      setConfiguredSource(data.configuredSource ?? 'env');
      return true;
    } catch {
      setError('Ошибка связи с сервером.');
      return false;
    } finally {
      setSubmitting(false);
    }
  }, []);

  const logout = useCallback(async () => {
    const activeToken = token;
    setToken(null);
    setCookieAuthenticated(false);
    setUsername(null);
    setError(null);
    try {
      const headers: Record<string, string> = {};
      if (activeToken) headers.Authorization = `Bearer ${activeToken}`;
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      });
    } catch {
      // Ignore network failure on logout
    }
    void checkStatus(null);
  }, [token, checkStatus]);

  return {
    loading,
    setupRequired,
    configuredSource,
    authenticated: Boolean(token) || cookieAuthenticated,
    username,
    token,
    error,
    submitting,
    setupOwner,
    login,
    logout,
    handleUnauthorized,
    clearError: useCallback(() => setError(null), []),
  };
}
