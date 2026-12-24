// Shrink photos before sending them: big enough for Claude to read coin dates and
// markings, small enough to upload on a weak beach signal.

import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import type { ScanImage } from './types';
import { t } from '../i18n';

const MAX_SIDE = 1600;
const THUMB_SIDE = 160;

async function jpegBase64(uri: string, maxSide: number, width?: number, height?: number, compress = 0.8): Promise<string> {
  const ctx = ImageManipulator.manipulate(uri);
  if (!width || !height || Math.max(width, height) > maxSide) {
    // Unknown size: resizing by width alone keeps the aspect ratio.
    ctx.resize(!width || !height || width >= height ? { width: maxSide } : { height: maxSide });
  }
  const image = await ctx.renderAsync();
  const saved = await image.saveAsync({ compress, format: SaveFormat.JPEG, base64: true });
  if (!saved.base64) throw new Error(t('Couldn’t prepare the photo.'));
  return saved.base64.replace(/^data:image\/\w+;base64,/, '');
}

export async function prepareScanImage(uri: string, width?: number, height?: number): Promise<ScanImage> {
  return { media_type: 'image/jpeg', data: await jpegBase64(uri, MAX_SIDE, width, height) };
}

export async function makeThumb(uri: string): Promise<string | null> {
  try {
    return t('data:image/jpeg;base64,{{v}}', { v: await jpegBase64(uri, THUMB_SIDE, undefined, undefined, 0.6) });
  } catch {
    return null;
  }
}
