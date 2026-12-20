import { ActivityIndicator, View } from 'react-native';
import { useFonts, Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold, Manrope_700Bold } from '@expo-google-fonts/manrope';
import { SpaceGrotesk_500Medium, SpaceGrotesk_600SemiBold, SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastHost } from './src/components/ToastHost';
import { LogoMark } from './src/components/Icon';
import { Txt } from './src/components/Text';
import { RouterProvider } from './src/navigation/Router';
import { AppProvider, useApp } from './src/state/AppContext';
import { colors, fonts } from './src/theme';

function Splash() {
  return (
    <View style={{ flex: 1, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center', gap: 18 }}>
      <StatusBar style="light" />
      <LogoMark size={74} color={colors.white} accent={colors.accent} />
      <View style={{ alignItems: 'center', gap: 4 }}>
        <Txt style={{ fontFamily: fonts.display, fontSize: 22, color: colors.white, letterSpacing: -0.4 }}>SafeHaven</Txt>
        <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 10, color: 'rgba(255,255,255,0.5)', letterSpacing: 3 }}>RESPONDER</Txt>
      </View>
      <ActivityIndicator color={colors.accent} style={{ marginTop: 8 }} />
    </View>
  );
}

function Root() {
  const { booting } = useApp();
  if (booting) return <Splash />;
  return (
    <>
      <RouterProvider>
        <ToastHost />
      </RouterProvider>
    </>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    SpaceGrotesk_500Medium,
    SpaceGrotesk_600SemiBold,
    SpaceGrotesk_700Bold,
  });
  if (!fontsLoaded && !fontError) return <Splash />;
  return (
    <SafeAreaProvider>
      <AppProvider>
        <Root />
      </AppProvider>
    </SafeAreaProvider>
  );
}
