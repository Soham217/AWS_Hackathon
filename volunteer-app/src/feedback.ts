import { Platform } from 'react-native';

/** Web has no vibration API we rely on; native uses expo-haptics. Failures are silent. */
export async function tap(style: 'light' | 'medium' | 'heavy' | 'success' | 'warning' = 'light'): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const Haptics = await import('expo-haptics');
    if (style === 'success') await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    else if (style === 'warning') await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    else {
      const impact = style === 'heavy' ? Haptics.ImpactFeedbackStyle.Heavy : style === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light;
      await Haptics.impactAsync(impact);
    }
  } catch {
    // haptics are a nicety, never an error
  }
}

/** Local notification (native only). Called when a new mission arrives while the app is running. */
export async function notifyMission(title: string, body: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const Notifications = await import('expo-notifications');
    const permission = await Notifications.getPermissionsAsync();
    let status = permission.status;
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return;
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: true },
      trigger: null,
    });
  } catch {
    // notifications are optional; polling still updates the app
  }
}

export async function prepareNotifications(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const Notifications = await import('expo-notifications');
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    await Notifications.requestPermissionsAsync();
  } catch {
    // ignore
  }
}
