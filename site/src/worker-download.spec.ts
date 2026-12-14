// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { safeFetchText } from '../worker/ssrf';

const catalog = 'https://catalog.example/index.json';

describe('Registry download responses', () => {
  it('preserves cache metadata on a response without a body', async () => {
    const result = await safeFetchText(catalog, {
      fetchFn: async () => new Response(null, { status: 304, headers: { ETag: '"unchanged"' } }),
    });
    expect(result).toMatchObject({ ok: true, status: 304, headers: { etag: '"unchanged"' }, text: '' });
  });

  it('allows an empty successful response and returns an empty string', async () => {
    const result = await safeFetchText(catalog, {
      fetchFn: async () => new Response(null, { status: 204, headers: { 'Content-Length': '0' } }),
    });
    expect(result).toMatchObject({ ok: true, status: 204, text: '' });
  });

  it('measures the length of a multi-byte catalog in bytes', async () => {
    const text = 'café';
    const fetchFn = async (): Promise<Response> => new Response(text, { headers: { 'Content-Length': '5' } });
    const small = await safeFetchText(catalog, { fetchFn, maxBytes: 4 });
    expect(small.ok).toBe(false);
    expect(small.error).toContain('Content-Length');
    const exact = await safeFetchText(catalog, { fetchFn, maxBytes: 5 });
    expect(exact).toMatchObject({ ok: true, text });
  });

  it.each([new Error('connection lost'), 'connection lost'])('reports transport errors without a partial document (%#)', async (reason) => {
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(reason);
    const result = await safeFetchText(catalog, { fetchFn });
    expect(result).toMatchObject({ ok: false, status: 0, error: 'connection lost', text: '' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('reports an incomplete location response without retrying', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 301 }));
    const result = await safeFetchText(catalog, { fetchFn });
    expect(result.error).toContain('missing Location');
    expect(result.ok).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
