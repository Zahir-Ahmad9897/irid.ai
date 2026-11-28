import React from 'react';
import { Linking } from 'react-native';
import { Button } from './ui';
import { useNotifications } from '../state/NotificationProvider';

/** Institution accounts authenticate at the deployment configured by the operator. */
export function InstitutionPortalButton() {
  const { notify } = useNotifications();
  const address = process.env.EXPO_PUBLIC_INSTITUTION_TIMETABLE_URL;
  if (!address) return null;
  const open = async () => {
    try {
      const url = new URL(address);
      if (url.protocol !== 'https:' || url.username || url.password) {
        throw new Error('Invalid portal configuration');
      }
      await Linking.openURL(url.href);
    } catch {
      notify('The university timetable portal could not be opened. Contact your university administrator.', 'error');
    }
  };
  return <Button label="Open university timetable portal" icon="open-outline" onPress={() => { void open(); }} />;
}
