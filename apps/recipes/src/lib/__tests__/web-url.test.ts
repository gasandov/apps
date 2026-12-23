import { isWebUrl } from '../web-url';

describe('isWebUrl', () => {
  it.each(['https://www.instagram.com/p/abc/', 'http://ejemplo.mx', 'HTTPS://EJEMPLO.MX'])(
    'accepts %s',
    (url) => {
      expect(isWebUrl(url)).toBe(true);
    },
  );

  it.each(['', 'ejemplo.mx', 'javascript:alert(1)', 'file:///etc/hosts', 'https://con espacio'])(
    'rejects "%s"',
    (url) => {
      expect(isWebUrl(url)).toBe(false);
    },
  );
});
