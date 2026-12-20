import { buildWidgetHtml, parseWidgetMessage } from '../turnstile-widget';

describe('parseWidgetMessage', () => {
  it('reads a token', () => {
    expect(parseWidgetMessage('{"type":"token","token":"abc"}')).toEqual({
      type: 'token',
      token: 'abc',
    });
  });

  it('reads the interactive and error signals', () => {
    expect(parseWidgetMessage('{"type":"interactive"}')).toEqual({ type: 'interactive' });
    expect(parseWidgetMessage('{"type":"error"}')).toEqual({ type: 'error' });
  });

  it('ignores anything else', () => {
    expect(parseWidgetMessage('not json')).toBeUndefined();
    expect(parseWidgetMessage('{"type":"token"}')).toBeUndefined();
    expect(parseWidgetMessage('{"type":"token","token":""}')).toBeUndefined();
    expect(parseWidgetMessage('{"type":"other"}')).toBeUndefined();
    expect(parseWidgetMessage('null')).toBeUndefined();
  });
});

describe('buildWidgetHtml', () => {
  it('renders the widget with the given site key', () => {
    const html = buildWidgetHtml('SITE-KEY');
    expect(html).toContain('"sitekey":"SITE-KEY"');
    expect(html).toContain('interaction-only');
    expect(html).toContain('before-interactive-callback');
  });
});
