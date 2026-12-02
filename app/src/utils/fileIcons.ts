import {
  File,
  FileArchive,
  FileImage,
  FileMusic,
  FileSpreadsheet,
  FileText,
  FileVideo,
  type LucideIcon,
} from 'lucide-react-native';

export function fileIconFor(fileType?: string | null, mimeType?: string | null): LucideIcon {
  const mime = mimeType || '';
  if (fileType === 'photo') {
    return FileImage;
  }
  if (fileType === 'video') {
    return FileVideo;
  }
  if (fileType === 'audio') {
    return FileMusic;
  }
  if (mime.includes('sheet') || mime.includes('excel') || mime.includes('csv')) {
    return FileSpreadsheet;
  }
  if (mime.includes('zip') || mime.includes('rar') || mime.includes('7z') || mime.includes('tar')) {
    return FileArchive;
  }
  if (mime.includes('pdf') || mime.includes('word') || mime.startsWith('text/')) {
    return FileText;
  }
  return File;
}
