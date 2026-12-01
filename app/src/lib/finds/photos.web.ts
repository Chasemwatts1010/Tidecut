// Web preview only: there's no app folder, so photos are kept as data URLs.

import { ApiError, authHeaders, normalizeBaseUrl } from '../api';

const store = new Map<string, string>();
const KEY = (name: string) => `tidecut:photo:${name}`;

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
  if (!uri) throw new ApiError('Photo file is missing on this device.');
  const blob = await (await fetch(uri)).blob();
  let res: Response;
  try {
    res = await fetch(`${normalizeBaseUrl(baseUrl)}/finds/${findId}/photo`, {
      method: 'PUT',
      headers: { ...authHeaders(token), 'Content-Type': blob.type || 'image/jpeg' },
      body: blob,
    });
  } catch {
    throw new ApiError("Can't reach the server to upload the photo.", true);
  }
  if (!res.ok) throw new ApiError(`Photo upload failed (${res.status})`);
}

export async function downloadPhoto(baseUrl: string, token: string, findId: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${normalizeBaseUrl(baseUrl)}/finds/${findId}/photo`, { headers: authHeaders(token) });
  } catch {
    throw new ApiError("Can't reach the server to download the photo.", true);
  }
  if (!res.ok) throw new ApiError(`Photo download failed (${res.status})`);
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
