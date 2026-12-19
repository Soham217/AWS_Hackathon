import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, Platform, StyleSheet, View } from 'react-native';
import { useApp } from '../state/AppContext';
import { CompleteScreen } from '../screens/CompleteScreen';
import { FoundScreen } from '../screens/FoundScreen';
import { JoinScreen } from '../screens/JoinScreen';
import { MissionScreen } from '../screens/MissionScreen';
import { ReuniteScreen } from '../screens/ReuniteScreen';
import { TabShell } from '../screens/TabShell';
import { RouterContext } from './routerContext';
import type { MissionsFilter, Route, TabName } from './routerContext';

function routeKey(route: Route, index: number): string {
  return `${route.name}:${'id' in route ? route.id : ''}:${index}`;
}

function renderRoute(route: Route) {
  switch (route.name) {
    case 'join':
      return <JoinScreen />;
    case 'tabs':
      return <TabShell />;
    case 'mission':
      return <MissionScreen route={route} />;
    case 'found':
      return <FoundScreen route={route} />;
    case 'reunite':
      return <ReuniteScreen route={route} />;
    case 'complete':
      return <CompleteScreen route={route} />;
  }
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const { session, booting } = useApp();
  const [stack, setStack] = useState<Route[]>([{ name: 'join' }]);
  const [tab, setTab] = useState<TabName>('respond');
  const [missionsFilter, setMissionsFilter] = useState<MissionsFilter>('active');
  const progress = useRef(new Animated.Value(1)).current;
  const pending = useRef<'push' | 'pop' | 'none'>('none');
  const animating = useRef(false);

  // Sign-in / sign-out moves the root screen.
  useEffect(() => {
    if (booting) return;
    setStack((current) => {
      if (!session && current[0].name !== 'join') return [{ name: 'join' }];
      if (session && current[0].name === 'join') return [{ name: 'tabs' }];
      return current;
    });
  }, [session, booting]);

  // The new screen is mounted first, then the shared transition runs (web Animated needs that order).
  useEffect(() => {
    if (pending.current !== 'push') return;
    pending.current = 'none';
    Animated.timing(progress, {
      toValue: 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start(() => {
      animating.current = false;
    });
  }, [stack, progress]);

  const push = useCallback(
    (route: Route) => {
      if (animating.current) return;
      animating.current = true;
      progress.setValue(0);
      pending.current = 'push';
      setStack((current) => [...current, route]);
    },
    [progress],
  );

  const replace = useCallback(
    (route: Route) => {
      progress.setValue(1);
      pending.current = 'none';
      animating.current = false;
      setStack((current) => [...current.slice(0, -1), route]);
    },
    [progress],
  );

  const reset = useCallback(
    (route: Route) => {
      progress.setValue(1);
      pending.current = 'none';
      animating.current = false;
      setStack([route]);
    },
    [progress],
  );

  const back = useCallback(() => {
    if (animating.current) return;
    animating.current = true;
    pending.current = 'pop';
    Animated.timing(progress, {
      toValue: 0,
      duration: 200,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start(({ finished }) => {
      animating.current = false;
      if (finished) {
        setStack((current) => (current.length > 1 ? current.slice(0, -1) : current));
        // The revealed screen is now the top one: it must be fully visible for the next push.
        progress.setValue(1);
      }
    });
  }, [progress]);

  // Android hardware back: pop the app stack first, then let the OS close the app.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length > 1) {
        back();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [back, stack.length]);

  // Release the guard once the push transition has finished.
  // While signing out, the session is already gone but the stack reset runs in an effect. Render the
  // join screen immediately so no signed-in screen ever sees a null session.
  const rendered = session ? stack : [{ name: 'join' } as Route];

  return (
    <RouterContext.Provider value={{ tab, setTab, missionsFilter, setMissionsFilter, push, replace, back, reset, canGoBack: stack.length > 1 }}>
      <View style={{ flex: 1 }}>
        {rendered.map((route, index) => {
          const isTop = index === rendered.length - 1;
          return (
            <Animated.View
              key={routeKey(route, index)}
              pointerEvents={isTop ? 'auto' : 'none'}
              style={[
                StyleSheet.absoluteFill,
                isTop && index > 0
                  ? {
                      opacity: progress,
                      transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [34, 0] }) }],
                    }
                  : null,
              ]}
            >
              {renderRoute(route)}
            </Animated.View>
          );
        })}
      </View>
      {children}
    </RouterContext.Provider>
  );
}
