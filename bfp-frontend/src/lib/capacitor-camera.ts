/**
 * Capacitor Camera Utility
 * Provides native camera access on iOS/Android, falls back to web on browsers
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource, Photo } from '@capacitor/camera';

export type PhotoSource = 'camera' | 'library';

export interface CapturedPhoto {
  file: File;
  webPath: string;
  source: PhotoSource;
  /** Location/time read natively from the original photo (iOS library picks). */
  exif?: {
    latitude: number | null;
    longitude: number | null;
    dateTime: Date | null;
  };
}

/**
 * App-local iOS plugin (ios/App/App/PhotoPickerPlugin.swift).
 * Picks the ORIGINAL library photo via PHPicker, so GPS and capture time survive
 * even without Full Photos access or when the original is still in iCloud.
 */
interface PhotoPickerPlugin {
  pickPhoto(): Promise<{
    cancelled?: boolean;
    webPath?: string;
    latitude?: number;
    longitude?: number;
    dateTime?: string;
  }>;
  chooseSource(options?: { title?: string }): Promise<{ source: 'camera' | 'library' | 'cancel' }>;
}
const PhotoPicker = registerPlugin<PhotoPickerPlugin>('PhotoPicker');

function useNativeIOSPicker(): boolean {
  return Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('PhotoPicker');
}

/**
 * Check if running on native platform (iOS/Android)
 */
export function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * Check if camera plugin is available
 */
export function isCameraAvailable(): boolean {
  return Capacitor.isPluginAvailable('Camera');
}

/**
 * Request camera permissions (iOS requires explicit permission)
 */
export async function requestCameraPermissions(
  needs: Array<'camera' | 'photos'> = ['camera', 'photos']
): Promise<boolean> {
  if (!isNativePlatform()) return true;

  try {
    const status = await Camera.requestPermissions({ permissions: needs });
    // 'limited' photo access is enough to pick a photo
    const cameraOk = !needs.includes('camera') || status.camera === 'granted';
    const photosOk = !needs.includes('photos') || status.photos === 'granted' || status.photos === 'limited';
    return cameraOk && photosOk;
  } catch (error) {
    console.error('Camera permission error:', error);
    return false;
  }
}

/**
 * Convert Capacitor Photo to File object
 */
async function photoToFile(photo: Photo, source: PhotoSource): Promise<File> {
  // Get the image as base64 or fetch from webPath
  let blob: Blob;

  if (photo.base64String) {
    // Convert base64 to blob
    const byteCharacters = atob(photo.base64String);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    blob = new Blob([byteArray], { type: `image/${photo.format}` });
  } else if (photo.webPath) {
    // Fetch from webPath
    const response = await fetch(photo.webPath);
    blob = await response.blob();
  } else {
    throw new Error('No image data available');
  }

  // Create File object with timestamp name
  const timestamp = Date.now();
  const filename = `catch_${timestamp}.${photo.format || 'jpeg'}`;

  return new File([blob], filename, {
    type: `image/${photo.format || 'jpeg'}`,
    lastModified: timestamp,
  });
}

/**
 * Take a photo using native camera
 */
export async function takeNativePhoto(): Promise<CapturedPhoto> {
  const photo = await Camera.getPhoto({
    quality: 90,
    allowEditing: false,
    resultType: CameraResultType.Uri,
    source: CameraSource.Camera,
    saveToGallery: true,
    correctOrientation: true,
  });

  const file = await photoToFile(photo, 'camera');

  return {
    file,
    webPath: photo.webPath || '',
    source: 'camera',
  };
}

/**
 * Pick a photo from library using native picker
 */
export async function pickNativePhoto(): Promise<CapturedPhoto | null> {
  if (useNativeIOSPicker()) {
    // No Photos permission needed: PHPicker returns the original file.
    const picked = await PhotoPicker.pickPhoto();
    if (picked.cancelled || !picked.webPath) return null;

    const blob = await (await fetch(picked.webPath)).blob();
    const timestamp = Date.now();
    const file = new File([blob], `catch_${timestamp}.jpeg`, {
      type: 'image/jpeg',
      lastModified: timestamp,
    });
    const hasGps = typeof picked.latitude === 'number' && typeof picked.longitude === 'number';
    const date = picked.dateTime ? new Date(picked.dateTime) : null;

    return {
      file,
      webPath: picked.webPath,
      source: 'library',
      exif: {
        latitude: hasGps ? picked.latitude! : null,
        longitude: hasGps ? picked.longitude! : null,
        dateTime: date && !isNaN(date.getTime()) ? date : null,
      },
    };
  }

  const hasPermission = await requestCameraPermissions(['photos']);
  if (!hasPermission) {
    throw new Error('Photo library permission denied');
  }

  const photo = await Camera.getPhoto({
    quality: 90,
    allowEditing: false,
    resultType: CameraResultType.Uri,
    source: CameraSource.Photos,
    correctOrientation: true,
  });

  const file = await photoToFile(photo, 'library');

  return {
    file,
    webPath: photo.webPath || '',
    source: 'library',
  };
}

/**
 * Show action sheet to choose camera or library
 * On native: shows native options
 * On web: triggers file input
 */
export async function capturePhoto(preferredSource?: PhotoSource): Promise<CapturedPhoto | null> {
  if (!isNativePlatform()) {
    // On web, return null - caller should use file input
    return null;
  }

  try {
    // On iOS, show our own source sheet so library picks go through PhotoPicker
    if (!preferredSource && useNativeIOSPicker()) {
      const { source } = await PhotoPicker.chooseSource({ title: 'Add Photo' });
      if (source === 'cancel') return null;
      preferredSource = source;
    }

    if (preferredSource === 'camera') {
      const hasPermission = await requestCameraPermissions(['camera']);
      if (!hasPermission) {
        throw new Error('Camera permission denied');
      }
      return await takeNativePhoto();
    } else if (preferredSource === 'library') {
      return await pickNativePhoto();
    }

    // Android, no preference: plugin's own prompt (needs both permissions)
    const hasPermission = await requestCameraPermissions();
    if (!hasPermission) {
      throw new Error('Camera permission denied');
    }

    // If no preference, use Camera.getPhoto with Prompt source
    // This shows a native action sheet on iOS
    const photo = await Camera.getPhoto({
      quality: 90,
      allowEditing: false,
      resultType: CameraResultType.Uri,
      source: CameraSource.Prompt,
      saveToGallery: true,
      correctOrientation: true,
      promptLabelHeader: 'Add Photo',
      promptLabelPhoto: 'Choose from Library',
      promptLabelPicture: 'Take Photo',
    });

    // Determine source based on how user chose
    const source: PhotoSource = photo.saved ? 'camera' : 'library';
    const file = await photoToFile(photo, source);

    return {
      file,
      webPath: photo.webPath || '',
      source,
    };
  } catch (error: any) {
    // User cancelled or error
    if (error.message?.includes('cancelled') || error.message?.includes('canceled')) {
      return null;
    }
    console.error('Capture photo error:', error);
    throw error;
  }
}
