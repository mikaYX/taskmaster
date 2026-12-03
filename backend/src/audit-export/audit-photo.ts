import { Logger } from '@nestjs/common';

const logger = new Logger('AuditPhoto');
const MAX_SIDE = 1600;
/** Refuses images that would take hundreds of megabytes once decoded. */
const MAX_PIXELS = 100_000_000;

type Sharp = typeof import('sharp');
let loaded: Sharp | null | undefined;

/** The image library is native: the file is still produced where it cannot load. */
export function loadSharp(): Sharp | null {
  if (loaded === undefined) {
    try {
      loaded = require('sharp') as Sharp;
      loaded.cache(false);
    } catch (error) {
      logger.warn(
        `Image library unavailable, photos are embedded as they are: ${String(error)}`,
      );
      loaded = null;
    }
  }
  return loaded;
}

export type PreparedPhoto =
  { data: Buffer } | { omitted: 'format' | 'unreadable' };

/** Turns a stored photo into something a PDF can hold: an upright, reasonably sized JPEG. */
export async function preparePhoto(
  input: Buffer,
  mimeType: string,
  sharp: Sharp | null = loadSharp(),
): Promise<PreparedPhoto> {
  if (!sharp) {
    return mimeType === 'image/jpeg' || mimeType === 'image/png'
      ? { data: input }
      : { omitted: 'format' };
  }
  try {
    const data = await sharp(input, { limitInputPixels: MAX_PIXELS })
      .rotate()
      .resize({
        width: MAX_SIDE,
        height: MAX_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80 })
      .toBuffer();
    return { data };
  } catch {
    return { omitted: 'unreadable' };
  }
}
