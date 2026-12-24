// Web preview only: there's no app folder, so photos are kept as data URLs.

import { ApiError, authHeaders, normalizeBaseUrl } from '../api';
import { t } from '../i18n';

const store = new Map<string, string>();
const KEY = (name: string) => t('tidecut:photo:{{name}}', { name: name });

export async function storePhoto(sourceUri: string, id: string): Promise<string> {
  const blob = await (await fetch(sourceUri)).blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  const name = `${id}.jpg`;
  store.set(name, dataUrl);
  try {
    localStorage.setItem(KEY(name), dataUrl);
  } catch {}
  return name;
}

export function photoUri(name: string): string {
  try {
    return store.get(name) ?? localStorage.getItem(KEY(name)) ?? '';
  } catch {
    return store.get(name) ?? '';
  }
}

export function deletePhoto(name: string): void {
  store.delete(name);
  try {
    localStorage.removeItem(KEY(name));
  } catch {}
}

export async function uploadPhoto(baseUrl: string, token: string, findId: string, name: string): Promise<void> {
  const uri = photoUri(name);
  if (!uri) throw new ApiError(t('Photo file is missing on this device.'));
  const blob = await (await fetch(uri)).blob();
  let res: Response;
  try {
    res = await fetch(`${normalizeBaseUrl(baseUrl)}/finds/${findId}/photo`, {
      method: 'PUT',
      headers: { ...authHeaders(token), 'Content-Type': blob.type || 'image/jpeg' },
      body: blob,
    });
  } catch {
    throw new ApiError(t('Can\'t reach the server to upload the photo.'), true);
  }
  if (!res.ok) throw new ApiError(t('Photo upload failed ({{status}})', { status: res.status }));
}

export async function downloadPhoto(baseUrl: string, token: string, findId: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${normalizeBaseUrl(baseUrl)}/finds/${findId}/photo`, { headers: authHeaders(token) });
  } catch {
    throw new ApiError(t('Can\'t reach the server to download the photo.'), true);
  }
  if (!res.ok) throw new ApiError(t('Photo download failed ({{status}})', { status: res.status }));
  const blob = await res.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  const name = `${findId}.jpg`;
  store.set(name, dataUrl);
  try {
    localStorage.setItem(KEY(name), dataUrl);
  } catch {}
  return name;
}

export function deleteAllPhotos(): void {
  store.clear();
  try {
    Object.keys(localStorage).filter((k) => k.startsWith('tidecut:photo:')).forEach((k) => localStorage.removeItem(k));
  } catch {}
}
