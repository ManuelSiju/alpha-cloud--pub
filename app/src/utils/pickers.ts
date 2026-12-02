import { Alert, Linking, PermissionsAndroid, Platform } from 'react-native';
import {
  launchCamera,
  launchImageLibrary,
  type ImagePickerResponse,
} from 'react-native-image-picker';
import DocumentPicker from 'react-native-document-picker';
import { withoutAutoLock } from '../store/authStore';

export interface PickedFile {
  uri: string;
  name: string;
  type: string;
  size?: number;
}

// The manifest declares CAMERA, so Android refuses to open the camera until
// the user has granted it at runtime.
async function ensureCameraPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
  if (result === PermissionsAndroid.RESULTS.GRANTED) {
    return true;
  }
  if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
    Alert.alert(
      'Camera blocked',
      'Allow camera access for Alpha Cloud in Settings to take photos.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings() },
      ],
    );
  }
  return false;
}

export function pickerError(result: ImagePickerResponse): string | null {
  switch (result.errorCode) {
    case undefined:
      return null;
    case 'camera_unavailable':
      return 'No camera is available on this device.';
    case 'permission':
      return 'Alpha Cloud is not allowed to use the camera or photos. Allow it in Settings.';
    default:
      return result.errorMessage || 'Something went wrong.';
  }
}

const TEMP_NAME = /^rn_image_picker_lib_temp_/i;

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(
    d.getMinutes(),
  )}${p(d.getSeconds())}`;
}

/**
 * A readable name like the phone's own: IMG_20261013_142233.jpg. The picker
 * hands back temporary copies named rn_image_picker_lib_temp_<uuid>.jpg, which
 * would otherwise show up in the Family Stash.
 */
export function friendlyName(
  asset: { fileName?: string; type?: string; timestamp?: string; originalPath?: string },
  index = 0,
  now = new Date(),
): string {
  const original = asset.originalPath?.split('/').pop();
  if (original && !TEMP_NAME.test(original)) {
    return original;
  }
  if (asset.fileName && !TEMP_NAME.test(asset.fileName)) {
    return asset.fileName;
  }
  const ext = (
    asset.fileName?.match(/\.[a-z0-9]+$/i)?.[0] ||
    (asset.type?.startsWith('video/') ? '.mp4' : '.jpg')
  ).toLowerCase();
  const taken = asset.timestamp ? new Date(asset.timestamp) : now;
  const date = Number.isNaN(taken.getTime()) ? now : taken;
  const prefix = asset.type?.startsWith('video/') ? 'VID' : 'IMG';
  return `${prefix}_${stamp(date)}${index ? `_${index + 1}` : ''}${ext}`;
}

function toPicked(result: ImagePickerResponse): PickedFile[] {
  const error = pickerError(result);
  if (error) {
    throw new Error(error);
  }
  return (result.assets || [])
    .filter((a) => a.uri)
    .map((a, i) => ({
      uri: a.uri!,
      name: friendlyName(a, i),
      type: a.type || 'application/octet-stream',
      size: a.fileSize,
    }));
}

// Every picker runs inside withoutAutoLock(): leaving the app for the camera
// or gallery must never trigger the PIN screen.

export function takePhotoOrVideo(mediaType: 'photo' | 'video'): Promise<PickedFile[]> {
  return withoutAutoLock(async () => {
    if (!(await ensureCameraPermission())) {
      return [];
    }
    return toPicked(
      await launchCamera({
        mediaType,
        quality: 0.9,
        // Keep the shot in the phone's gallery too, like the camera app would.
        saveToPhotos: true,
        videoQuality: 'high',
        includeExtra: true,
      }),
    );
  });
}

export function pickFromGallery(): Promise<PickedFile[]> {
  return withoutAutoLock(async () =>
    toPicked(
      await launchImageLibrary({
        mediaType: 'mixed',
        selectionLimit: 0,
        quality: 0.9,
        includeExtra: true,
      }),
    ),
  );
}

export function pickDocuments(): Promise<PickedFile[]> {
  return withoutAutoLock(async () => {
    try {
      // copyTo: Android only lends access to a picked file until the app
      // restarts; a private copy lets an interrupted upload resume later.
      const results = await DocumentPicker.pick({
        type: [DocumentPicker.types.allFiles],
        allowMultiSelection: true,
        copyTo: 'cachesDirectory',
      });
      return results.map((r) => ({
        uri: r.fileCopyUri || r.uri,
        name: r.name || 'file',
        type: r.type || 'application/octet-stream',
        size: r.size ?? undefined,
      }));
    } catch (err) {
      if (DocumentPicker.isCancel(err)) {
        return [];
      }
      throw new Error('Could not open the file picker.');
    }
  });
}
