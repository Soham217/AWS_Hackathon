import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/**
 * Token and preference storage. SecureStore (Keychain/Keystore) on a phone, localStorage on web
 * (where SecureStore is unavailable). Never stores the access code.
 */
export async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(key);
}

export async function setItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // private mode: preferences simply do not persist
    }
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

export async function removeItem(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

export const STORAGE_KEYS = {
  session: 'safehaven.volunteer.session',
  apiUrl: 'safehaven.volunteer.apiUrl',
  haptics: 'safehaven.volunteer.haptics',
} as const;
