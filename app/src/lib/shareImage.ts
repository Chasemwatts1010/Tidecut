// Turn a share card into a picture and open the share sheet (iPhone app only).

import * as Sharing from 'expo-sharing';
import type { ComponentRef, RefObject } from 'react';
import { Platform, Share, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { t } from './i18n';

export const CAN_SHARE_IMAGES = Platform.OS !== 'web';

export async function shareCard(ref: RefObject<ComponentRef<typeof View> | null>, message: string): Promise<void> {
  if (!ref.current) throw new Error(t('The card isn’t ready yet.'));
  // 3x the on-screen size: a sharp 1020 x 1275 image.
  const uri = await captureRef(ref, { format: 'png', quality: 1, result: 'tmpfile', width: 1020, height: 1275 });
  if (Platform.OS === 'ios') {
    // The iOS share sheet takes the picture and the text together.
    await Share.share({ url: uri, message });
    return;
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error(t('Sharing isn’t available on this device.'));
  await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share' });
}
