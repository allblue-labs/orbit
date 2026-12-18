import {
  AcquisitionHttp,
  destination,
  validateBytes,
  retryAfter,
} from './adapters';
import { OutboundDns } from '../../../network/outbound-dns';

describe('TK-02 | limites de aquisição', () => {
  it.each([
    'http://example.org',
    'https://example.org:8443',
    'https://x@example.org',
    'https://evil.test',
    'https://127.0.0.1',
    'https://example.org/?token=secret',
  ])('impede %s', (url) => {
    expect(() => destination(url, 'example.org')).toThrow();
  });
  it('bloqueia DNS misto antes de conectar', async () => {
    const dns = new OutboundDns();
    jest.spyOn(dns, 'resolve').mockResolvedValue([
      { address: '1.1.1.1', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]);
    await expect(
      new AcquisitionHttp(dns).acquire(
        'https://example.org/',
        'example.org',
        'JSON',
        () => Promise.resolve(),
      ),
    ).rejects.toThrow('SSRF_DENIED');
  });
  it('recusa formato falso, conteúdo ativo e arquivo grande', async () => {
    await expect(
      validateBytes('JSON', Buffer.from('{}'), 'text/html'),
    ).rejects.toThrow();
    await expect(validateBytes('CSV', Buffer.from('<html>'))).rejects.toThrow();
    await expect(
      validateBytes('HTML', Buffer.from('<html><script>')),
    ).rejects.toThrow();
    await expect(
      validateBytes('XLSX', Buffer.from('PKinvalid')),
    ).rejects.toThrow();
    await expect(validateBytes('PDF', Buffer.alloc(8388609))).rejects.toThrow();
    await expect(
      validateBytes('PDF', Buffer.from('%PDF-1.7 /JavaScript %%EOF')),
    ).rejects.toThrow();
    await validateBytes('CSV', Buffer.from('x,y\n1,2'));
    await validateBytes('HTML', Buffer.from('<html><body>teste</body></html>'));
  });
  it('recusa fórmulas em colunas internas e aceita temperaturas negativas', async () => {
    for (const cell of ['"=SUM(A1)"', ' @teste', '-cmd']) {
      await expect(
        validateBytes('CSV', Buffer.from('a,b\n1,' + cell)),
      ).rejects.toThrow('INVALID_CONTENT');
    }
    await validateBytes('CSV', Buffer.from('a,b\n1,-12.5'));
  });
  it('respeita Retry-After em segundos e data HTTP', () => {
    expect(retryAfter('60')).toBe(60000);
    expect(
      retryAfter(new Date(Date.now() + 90000).toUTCString()),
    ).toBeGreaterThan(88000);
    expect(() => retryAfter('999999999')).toThrow();
  });
});
