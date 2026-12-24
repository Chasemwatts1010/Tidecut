// Photos live in the app's own Documents/finds folder (the camera's copy can be
// cleaned up by iOS). We store only the file name and rebuild the full path at
// runtime, because iOS changes the app folder's path on every update.

import { Directory, File, Paths, UploadType } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { ApiError, authHeaders, normalizeBaseUrl } from '../api';
import { t } from '../i18n';

const MAX_SIDE = 1600;

function folder(): Directory {
  const dir = new Directory(Paths.document, 'finds');
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/** Shrink to at most 1600 px, save as JPEG in the app folder, return the file name. */
export async function storePhoto(sourceUri: string, id: string, width?: number, height?: number): Promise<string> {
  const ctx = ImageManipulator.manipulate(sourceUri);
  if (width && height && Math.max(width, height) > MAX_SIDE) {
    ctx.resize(width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  }
  const image = await ctx.renderAsync();
  const saved = await image.saveAsync({ compress: 0.75, format: SaveFormat.JPEG });
  const name = `${id}.jpg`;
  await new File(saved.uri).move(new File(folder(), name), { overwrite: true });
  return name;
}

export function photoUri(name: string): string {
  return new File(folder(), name).uri;
}

export function deletePhoto(name: string): void {
  try {
    const f = new File(folder(), name);
    if (f.exists) f.delete();
  } catch (e) {
    console.warn("Couldn't delete photo", name, e);
  }
}

export async function uploadPhoto(baseUrl: string, token: string, findId: string, name: string): Promise<void> {
  const file = new File(folder(), name);
  if (!file.exists) throw new ApiError(t('Photo file is missing on this phone.'));
  let res: { status: number; body: string };
  try {
    res = await file.upload(t('{{normalizeBaseUrl}}/finds/{{findId}}/photo', { normalizeBaseUrl: normalizeBaseUrl(baseUrl), findId: findId }), {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      mimeType: 'image/jpeg',
      // The default background session outlives the app and is meant for app-extension style
      // transfers; a plain foreground request is all this needs and is the safer path.
      sessionType: 'foreground',
      headers: { ...authHeaders(token), 'Content-Type': 'image/jpeg' },
    });
  } catch {
    throw new ApiError(t('Can\'t reach the server to upload the photo.'), true);
  }
  if (res.status < 200 || res.status >= 300) {
    let detail = '';
    try {
      detail = JSON.parse(res.body).detail ?? '';
    } catch {}
    throw new ApiError(t('Photo upload failed ({{status}}){{v}}', { status: res.status, v: detail ? `: ${detail}` : '' }));
  }
}

/** Download a find's photo from the account (e.g. after signing in on a new phone). Returns the file name. */
export async function downloadPhoto(baseUrl: string, token: string, findId: string): Promise<string> {
  const name = `${findId}.jpg`;
  try {
    await File.downloadFileAsync(t('{{normalizeBaseUrl}}/finds/{{findId}}/photo', { normalizeBaseUrl: normalizeBaseUrl(baseUrl), findId: findId }), new File(folder(), name), {
      headers: authHeaders(token),
      idempotent: true,
    });
  } catch (e) {
    throw new ApiError(t('Couldn\'t download the photo: {{v}}', { v: e instanceof Error ? e.message : String(e) }), true);
  }
  return name;
}

/** Delete every find photo on this phone (signing out or deleting the account). */
export function deleteAllPhotos(): void {
  try {
    folder().delete();
  } catch (e) {
    console.warn("Couldn't delete photos", e);
  }
}
