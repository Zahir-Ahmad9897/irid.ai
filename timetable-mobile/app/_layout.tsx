import 'react-native-gesture-handler';
import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppErrorBoundary } from '../src/components/feedback/AppErrorBoundary';
import { GlobalToast } from '../src/components/feedback/GlobalToast';
import { LoadingScreen } from '../src/components/feedback/LoadingScreen';
import { NotificationProvider } from '../src/state/NotificationProvider';
import { PreferencesProvider, usePreferences } from '../src/state/PreferencesProvider';
import { WorkspaceProvider, useWorkspace } from '../src/state/WorkspaceProvider';

import { AuthProvider, useAuth } from '../src/auth/AuthProvider';
import { SubscriptionProvider } from '../src/subscription/SubscriptionProvider';

function Navigator() {
  const { loading: preferencesLoading, colorScheme } = usePreferences();
  const { loading: workspaceLoading } = useWorkspace();
  if (preferencesLoading || workspaceLoading) return <LoadingScreen />;
  return <>
    <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
    <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right', gestureEnabled: true }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="welcome" options={{ animation: 'fade' }} />
      <Stack.Screen name="contact" options={{ animation: 'fade' }} />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="resource/[page]" />
      <Stack.Screen name="import-academic" />
      <Stack.Screen name="pricing" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
      <Stack.Screen name="auth" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
      <Stack.Screen name="enroll" options={{ animation: 'slide_from_right', gestureEnabled: false }} />
      <Stack.Screen name="search" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
      <Stack.Screen name="admin" options={{ animation: 'slide_from_right' }} />
    </Stack>
    <GlobalToast />
  </>;
}

function AccountWorkspace() {
  const { user } = useAuth();
  return <WorkspaceProvider key={user?.id ?? 'signed-out'}>
    <AppErrorBoundary><Navigator /></AppErrorBoundary>
  </WorkspaceProvider>;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <SubscriptionProvider>
          <PreferencesProvider>
            <NotificationProvider>
              <AccountWorkspace />
            </NotificationProvider>
          </PreferencesProvider>
        </SubscriptionProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
