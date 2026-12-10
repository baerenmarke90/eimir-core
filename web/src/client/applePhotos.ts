import { registerPlugin } from '@capacitor/core';
import { isIosApp } from './config';

/**
 * Apple Fotos (#56): Apple's own photo picker in the iOS app
 * (`ios/App/App/IosApplePhotos.swift`). It shows the photo library including
 * iCloud, needs no library permission and returns the picked originals.
 * eimir. Pro, offered exactly like Google Fotos (Product Owner, 2026-12-10).
 */
interface PickedPhoto {
  webPath?: string;
  name: string;
  mimeType: string;
}

interface ApplePhotosPlugin {
  pick(options: { limit: number }): Promise<{ files: PickedPhoto[] }>;
}

const applePhotos = registerPlugin<ApplePhotosPlugin>('ApplePhotos');

/** Only the iOS app offers the entry; the runtime decides, not the viewport. */
export function applePhotosAvailable(): boolean {
  return isIosApp();
}

/** The picked photos as files; an empty list when the person cancels. */
export async function pickApplePhotos(limit: number): Promise<File[]> {
  const { files } = await applePhotos.pick({ limit: Math.max(1, limit) });
  return Promise.all(
    files
      .filter((photo) => photo.webPath)
      .map(async (photo) => {
        const response = await fetch(photo.webPath as string);
        if (!response.ok) throw new Error('Apple photo could not be read.');
        const blob = await response.blob();
        return new File([blob], photo.name, {
          type: photo.mimeType || blob.type,
        });
      }),
  );
}
