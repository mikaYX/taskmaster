import sharp from 'sharp';
import { AUDIT_FILE_TEXT } from './audit-file-text';
import { preparePhoto } from './audit-photo';

const picture = () =>
  sharp({
    create: { width: 3200, height: 800, channels: 4, background: '#ff000080' },
  });

describe('preparePhoto', () => {
  it.each(['webp', 'png', 'jpeg'] as const)(
    'turns a %s photo into a smaller JPEG',
    async (format) => {
      const input = await picture()[format]().toBuffer();
      const result = await preparePhoto(input, `image/${format}`);
      const data = 'data' in result ? result.data : Buffer.alloc(0);
      await expect(sharp(data).metadata()).resolves.toMatchObject({
        format: 'jpeg',
        width: 1600,
        height: 400,
      });
    },
  );

  it('reports a damaged photo', async () => {
    await expect(
      preparePhoto(Buffer.from('not a picture'), 'image/webp'),
    ).resolves.toEqual({ omitted: 'unreadable' });
  });

  it('keeps JPEG and PNG, and only references WebP, without the image library', async () => {
    const input = Buffer.from('raw');
    await expect(preparePhoto(input, 'image/png', null)).resolves.toEqual({
      data: input,
    });
    await expect(preparePhoto(input, 'image/webp', null)).resolves.toEqual({
      omitted: 'format',
    });
  });
});

describe('audit file texts', () => {
  it('has every sentence in both languages, with the same placeholders', () => {
    const { fr, en } = AUDIT_FILE_TEXT;
    expect(Object.keys(en)).toEqual(Object.keys(fr));
    for (const key of Object.keys(fr) as (keyof typeof fr)[]) {
      expect(en[key].match(/\{\w+\}/g)?.sort()).toEqual(
        fr[key].match(/\{\w+\}/g)?.sort(),
      );
    }
  });
});
