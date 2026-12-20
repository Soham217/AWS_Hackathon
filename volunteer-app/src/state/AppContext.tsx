import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { ApiError, createApi, defaultApiUrl } from '../api';
import { notifyMission, prepareNotifications, tap } from '../feedback';
import { getItem, removeItem, setItem, STORAGE_KEYS } from '../storage';
import type { Mission, MissionStatus, Session, Venue, VolunteerAvailability, VolunteerProfile, VolunteerRole } from '../types';

const POLL_MS = 5000;

export interface Toast {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'info';
}

interface AppContextValue {
  booting: boolean;
  session: Session | null;
  missions: Mission[];
  history: Mission[];
  venue: Venue | null;
  apiUrl: string;
  syncing: boolean;
  refreshing: boolean;
  online: boolean;
  syncError: string | null;
  lastSyncAt: number | null;
  toast: Toast | null;
  showToast: (message: string, tone?: Toast['tone']) => void;
  dismissToast: () => void;
  join: (input: { name: string; phone: string; role: VolunteerRole; accessCode: string }) => Promise<void>;
  signOut: (message?: string) => Promise<void>;
  refresh: (manual?: boolean) => Promise<void>;
  loadHistory: () => Promise<void>;
  loadMission: (id: string) => Promise<Mission | undefined>;
  claim: (missionId: string) => Promise<Mission>;
  advance: (missionId: string, status: MissionStatus, opts?: { note?: string; location?: { lat: number; lng: number } }) => Promise<Mission>;
  setAvailability: (availability: VolunteerAvailability) => Promise<void>;
  setApiUrl: (url: string) => Promise<void>;
  missionById: (id: string) => Mission | undefined;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const app = useContext(AppContext);
  if (!app) throw new Error('useApp must be used inside AppProvider');
  return app;
}

function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong';
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [history, setHistory] = useState<Mission[]>([]);
  const [venue, setVenue] = useState<Venue | null>(null);
  const [apiUrl, setApiUrlState] = useState(defaultApiUrl());
  const [syncing, setSyncing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [online, setOnline] = useState(true);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [appActive, setAppActive] = useState(AppState.currentState !== 'background');

  const sessionRef = useRef<Session | null>(null);
  const apiUrlRef = useRef(apiUrl);
  const seenRef = useRef<Set<string> | null>(null);
  const requestSeq = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  sessionRef.current = session;
  apiUrlRef.current = apiUrl;

  const showToast = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    const next = { id: Date.now(), message, tone };
    setToast(next);
    toastTimer.current = setTimeout(() => setToast(null), 3800);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(null);
  }, []);

  const clearSession = useCallback(async () => {
    await removeItem(STORAGE_KEYS.session);
    setSession(null);
    setMissions([]);
    setHistory([]);
    seenRef.current = null;
  }, []);

  const signOut = useCallback(
    async (message?: string) => {
      await clearSession();
      if (message) showToast(message, 'info');
    },
    [clearSession, showToast],
  );

  const handleAuthError = useCallback(
    async (err: unknown): Promise<boolean> => {
      if (err instanceof ApiError && err.status === 401) {
        await signOut('Your responder session expired. Join again.');
        return true;
      }
      return false;
    },
    [signOut],
  );

  const refresh = useCallback(async (manual = false) => {
    const current = sessionRef.current;
    if (!current) return;
    const api = createApi(apiUrlRef.current, current.token);
    const seq = ++requestSeq.current;
    if (manual) setRefreshing(true);
    else setSyncing(true);
    try {
      const [{ missions: nextMissions }, nextVenue] = await Promise.all([
        api.missions(),
        venue ? Promise.resolve(venue) : api.venue().catch(() => null),
      ]);
      // A slower older request must not overwrite the result of a newer one.
      if (seq !== requestSeq.current) return;
      setMissions(nextMissions);
      if (nextVenue) setVenue(nextVenue);
      setOnline(true);
      setSyncError(null);
      setLastSyncAt(Date.now());

      // Buzz once per newly dispatched mission (not for the backlog that exists when the app joins).
      const ids = new Set(nextMissions.map((m) => m.missionId));
      if (seenRef.current === null) {
        seenRef.current = ids;
      } else {
        const fresh = nextMissions.filter((m) => !seenRef.current!.has(m.missionId) && m.status === 'dispatched');
        seenRef.current = ids;
        if (fresh.length && Platform.OS !== 'web') {
          const first = fresh[0];
          void notifyMission('New match for the response team', `${first.child.zoneLabel ?? 'Venue'} · ${first.child.portfolio.approximateAge ?? 'child'} · match ${Math.round(first.matchScore)}`);
          void tap('warning');
        }
      }
    } catch (err) {
      if (await handleAuthError(err)) return;
      setOnline(false);
      setSyncError(messageOf(err));
    } finally {
      if (manual) setRefreshing(false);
      else setSyncing(false);
    }
  }, [venue, handleAuthError]);

  // Boot: restore the saved responder session and preferences.
  useEffect(() => {
    (async () => {
      const [savedUrl, savedSession] = await Promise.all([getItem(STORAGE_KEYS.apiUrl), getItem(STORAGE_KEYS.session)]);
      if (savedUrl) {
        setApiUrlState(savedUrl);
        apiUrlRef.current = savedUrl;
      }
      if (savedSession) {
        try {
          const parsed = JSON.parse(savedSession) as Session;
          setSession(parsed);
          sessionRef.current = parsed;
        } catch {
          await removeItem(STORAGE_KEYS.session);
        }
      }
      setBooting(false);
    })();
  }, []);

  // Poll while signed in and the app is in the foreground.
  useEffect(() => {
    if (!session) return;
    void refresh();
    if (!appActive) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [session, appActive, refresh]);

  // Refresh the responder profile once per token (availability changed on another device, or the
  // app restarted before the last preference was persisted).
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      try {
        const { volunteer } = await createApi(apiUrlRef.current, session.token).me();
        if (cancelled) return;
        setSession((current) => {
          if (!current) return current;
          const next = { ...current, volunteer };
          void setItem(STORAGE_KEYS.session, JSON.stringify(next));
          return next;
        });
      } catch (err) {
        await handleAuthError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Only when the token changes: a profile update must not re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.token, handleAuthError]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);

  const loadHistory = useCallback(async () => {
    const current = sessionRef.current;
    if (!current) return;
    try {
      const { missions: ended } = await createApi(apiUrlRef.current, current.token).missions(true);
      setHistory(ended);
    } catch (err) {
      await handleAuthError(err);
    }
  }, [handleAuthError]);

  const loadMission = useCallback(
    async (id: string) => {
      const current = sessionRef.current;
      if (!current) return undefined;
      try {
        const { mission } = await createApi(apiUrlRef.current, current.token).mission(id);
        if (mission.status === 'reunited' || mission.status === 'cancelled') {
          setMissions((list) => list.filter((m) => m.missionId !== mission.missionId));
          setHistory((list) => [mission, ...list.filter((m) => m.missionId !== mission.missionId)]);
        } else {
          setMissions((list) => (list.some((m) => m.missionId === mission.missionId) ? list.map((m) => (m.missionId === mission.missionId ? mission : m)) : [mission, ...list]));
        }
        return mission;
      } catch (err) {
        if (!(await handleAuthError(err))) showToast(messageOf(err), 'error');
        return undefined;
      }
    },
    [handleAuthError, showToast],
  );

  const join = useCallback(
    async (input: { name: string; phone: string; role: VolunteerRole; accessCode: string }) => {
      const api = createApi(apiUrlRef.current);
      const result = await api.join(input);
      const next: Session = { token: result.token, volunteer: result.volunteer };
      await setItem(STORAGE_KEYS.session, JSON.stringify(next));
      seenRef.current = null;
      setSession(next);
      void prepareNotifications();
      showToast(`Welcome, ${result.volunteer.name.split(' ')[0]}. You are on duty.`, 'success');
    },
    [showToast],
  );

  const claim = useCallback(
    async (missionId: string) => {
      const current = sessionRef.current!;
      try {
        const { mission } = await createApi(apiUrlRef.current, current.token).claim(missionId);
        setMissions((list) => list.map((m) => (m.missionId === mission.missionId ? mission : m)));
        showToast('Mission accepted. The team can see you are responding.', 'success');
        return mission;
      } catch (err) {
        if (await handleAuthError(err)) throw new Error('Your responder session expired. Join again.');
        throw err;
      }
    },
    [showToast, handleAuthError],
  );

  const advance = useCallback(
    async (missionId: string, status: MissionStatus, opts?: { note?: string; location?: { lat: number; lng: number } }) => {
      const current = sessionRef.current!;
      try {
        const { mission } = await createApi(apiUrlRef.current, current.token).advance(missionId, status, opts);
        setMissions((list) => list.map((m) => (m.missionId === mission.missionId ? mission : m)));
        if (mission.status === 'reunited' || mission.status === 'cancelled') {
          setHistory((list) => [mission, ...list.filter((m) => m.missionId !== mission.missionId)]);
        }
        return mission;
      } catch (err) {
        if (await handleAuthError(err)) throw new Error('Your responder session expired. Join again.');
        throw err;
      }
    },
    [handleAuthError],
  );

  const setAvailability = useCallback(async (availability: VolunteerAvailability) => {
    const current = sessionRef.current;
    if (!current) return;
    setSession((s) => (s ? { ...s, volunteer: { ...s.volunteer, availability } } : s));
    try {
      const { volunteer } = await createApi(apiUrlRef.current, current.token).updateProfile({ availability });
      setSession((s) => (s ? { ...s, volunteer } : s));
    } catch {
      // the toggle is cosmetic until the next poll; the server keeps the last value
    }
  }, []);

  const setApiUrl = useCallback(
    async (url: string) => {
      const clean = url.trim().replace(/\/+$/, '');
      await setItem(STORAGE_KEYS.apiUrl, clean);
      setApiUrlState(clean);
      apiUrlRef.current = clean;
      if (sessionRef.current) await signOut('Server changed. Join again on the new server.');
    },
    [signOut],
  );

  const missionById = useCallback((id: string) => missions.find((m) => m.missionId === id) ?? history.find((m) => m.missionId === id), [missions, history]);

  return (
    <AppContext.Provider
      value={{
        booting,
        session,
        missions,
        history,
        venue,
        apiUrl,
        syncing,
        refreshing,
        online,
        syncError,
        lastSyncAt,
        toast,
        showToast,
        dismissToast,
        join,
        signOut,
        refresh,
        loadHistory,
        loadMission,
        claim,
        advance,
        setAvailability,
        setApiUrl,
        missionById,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export type { VolunteerProfile };
