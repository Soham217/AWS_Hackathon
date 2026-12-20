import { createContext, useContext } from 'react';

export type TabName = 'respond' | 'missions' | 'profile';
export type MissionsFilter = 'active' | 'completed';

export type Route =
  | { name: 'join' }
  | { name: 'tabs' }
  | { name: 'mission'; id: string }
  | { name: 'found'; id: string }
  | { name: 'reunite'; id: string }
  | { name: 'complete'; id: string };

export interface Router {
  tab: TabName;
  setTab: (tab: TabName) => void;
  missionsFilter: MissionsFilter;
  setMissionsFilter: (filter: MissionsFilter) => void;
  push: (route: Route) => void;
  replace: (route: Route) => void;
  back: () => void;
  reset: (route: Route) => void;
  canGoBack: boolean;
}

export const RouterContext = createContext<Router | null>(null);

export function useRouter(): Router {
  const router = useContext(RouterContext);
  if (!router) throw new Error('useRouter must be used inside the RouterProvider');
  return router;
}
