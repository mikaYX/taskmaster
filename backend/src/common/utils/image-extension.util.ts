import { BadRequestException } from '@nestjs/common';

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/x-icon': '.ico',
};

/**
 * Extension of an image that anyone can open under `/public`. It comes from the
 * type FileValidationPipe read in the content, never from the name the client
 * sent: the web server derives the content type from it.
 */
export function imageExtension(file: { mimetype: string }): string {
  const extension = EXTENSIONS[file.mimetype];
  if (!extension) throw new BadRequestException('Unsupported image type');
  return extension;
}
