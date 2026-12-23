import { isFromNewerVersion } from './app-version';

describe('isFromNewerVersion', () => {
  it.each([
    ['1.2.3', '1.2.4', false],
    ['1.2.4', '1.2.4', false],
    ['1.2.4-beta.2', '1.2.4', false],
    ['unknown', '1.2.4', false],
    [undefined, '1.2.4', false],
    ['1.3.0', 'unknown', false],
    ['1.2.5', '1.2.4', true],
    ['1.2.4', '1.2.4-beta.2', true],
  ])('data of %s in %s: %s', (data, app, expected) => {
    expect(isFromNewerVersion(data, app)).toBe(expected);
  });
});
