import { describe, expect, it, vi } from 'vitest';
import {
  buildModelChain,
  callGeminiInteractions,
  isDeprecatedModel,
  parseInteractionsText,
} from '../worker/gemini';

describe('worker/gemini.ts', () => {
  it('builds a fallback chain with deprecated models removed', () => {
    expect(isDeprecatedModel('gemini-2.5-pro')).toBe(true);
    expect(isDeprecatedModel('gemini-2.0-flash')).toBe(true);
    expect(isDeprecatedModel('gemini-1.5-flash')).toBe(true);
    expect(isDeprecatedModel('gemini-3.6-flash')).toBe(true);
    expect(isDeprecatedModel('gemini-3.8-flash')).toBe(true);
    expect(isDeprecatedModel('gemini-3-flash-preview')).toBe(true);
    expect(isDeprecatedModel('gemini-4-argon')).toBe(true);
    expect(isDeprecatedModel('gemini-4-hydrogen')).toBe(false);
    expect(isDeprecatedModel('gemini-3.5-flash-lite')).toBe(false);

    expect(buildModelChain('gemini-2.5-pro')).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ]);
    expect(buildModelChain('gemini-4-hydrogen')).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ]);
    expect(buildModelChain('gemini-3.5-flash-lite')).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
    ]);
  });

  it('parses text from model_output steps', () => {
    const raw = {
      steps: [
        { type: 'model_input', content: [{ type: 'text', text: 'ignored' }] },
        {
          type: 'model_output',
          content: [
            { type: 'text', text: 'Hello ' },
            { type: 'image', data: 'abc' },
            { type: 'text', text: 'world' },
          ],
        },
        {
          type: 'model_output',
          content: { parts: [{ type: 'text', text: '!' }] },
        },
      ],
    };
    expect(parseInteractionsText(raw)).toBe('Hello \nworld\n!');
    expect(parseInteractionsText(null)).toBe('');
    expect(parseInteractionsText({})).toBe('');
  });

  it('posts to /v1/interactions with the key in the header and response_format top-level', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          steps: [{ type: 'model_output', content: [{ type: 'text', text: 'ok' }] }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const result = await callGeminiInteractions(
      {
        model: 'gemini-2.5-pro',
        input: [{ type: 'text', text: 'hi' }],
        generation_config: { temperature: 0.1, max_output_tokens: 2048 },
        response_format: { type: 'text', mime_type: 'application/json' },
      },
      { apiKey: 'test-key', fetchImpl: fetchMock as unknown as typeof fetch },
    );

    expect(result.ok).toBe(true);
    expect(result.text).toBe('ok');
    expect(result.model).toBe('gemini-4-hydrogen');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1/interactions');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
    const body = JSON.parse(String(init.body));
    expect(body.store).toBe(false);
    expect(body.response_format).toEqual({ type: 'text', mime_type: 'application/json' });
    expect(body.generation_config.max_output_tokens).toBe(2048);
    expect(body.model).toBe('gemini-4-hydrogen');
  });

  it('falls back on 503/404/429 and reports quotaExceeded when every model is limited', async () => {
    const okResponse = new Response(
      JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'ok' }] }] }),
      { status: 200 },
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(okResponse);

    const result = await callGeminiInteractions(
      { model: 'gemini-4-hydrogen', input: [{ type: 'text', text: 'hi' }] },
      { apiKey: 'test-key', fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(result.ok).toBe(true);
    expect(result.model).toBe('gemini-3.5-flash-lite');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const limited = vi.fn().mockResolvedValue(new Response('quota', { status: 429 }));
    const quota = await callGeminiInteractions(
      { model: 'gemini-4-hydrogen', input: [{ type: 'text', text: 'hi' }] },
      { apiKey: 'test-key', fetchImpl: limited as unknown as typeof fetch },
    );
    expect(quota.ok).toBe(false);
    expect(quota.quotaExceeded).toBe(true);
    expect(quota.status).toBe(429);
  });

  it('parses REST outputs and output_text formats cleanly', () => {
    expect(
      parseInteractionsText({
        outputs: [
          { type: 'thought', text: 'internal reasoning' },
          { type: 'text', text: 'Pierwsza linia' },
          { content: [{ type: 'text', text: 'Druga linia' }] },
        ],
      }),
    ).toBe('Pierwsza linia\nDruga linia');

    expect(parseInteractionsText({ output_text: 'Standalone output' })).toBe('Standalone output');
  });

  it('omits sampling params on gemini-4-*, flattens parts system_instruction, and falls back on 502', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ outputs: [{ type: 'text', text: 'Fallback ok' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const result = await callGeminiInteractions(
      {
        model: 'gemini-4-hydrogen',
        input: [{ type: 'text', text: 'hi' }],
        system_instruction: { parts: [{ text: 'System A' }, { text: 'System B' }] },
        generation_config: { temperature: 0.4, top_p: 0.9, top_k: 40, max_output_tokens: 1024 },
      },
      { apiKey: 'test-key', fetchImpl: fetchMock as unknown as typeof fetch },
    );

    expect(result.ok).toBe(true);
    expect(result.text).toBe('Fallback ok');
    expect(result.model).toBe('gemini-3.5-flash-lite');

    const firstBody = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(firstBody.system_instruction).toBe('System A\nSystem B');
    expect(firstBody.generation_config).toEqual({ max_output_tokens: 1024 });

    const secondBody = JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body));
    expect(secondBody.generation_config).toEqual({
      temperature: 0.4,
      top_p: 0.9,
      top_k: 40,
      max_output_tokens: 1024,
    });
  });

  it('does not retry fallback chain on explicit invalid API key 400 error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'API key not valid.' } }), { status: 400 }),
    );
    const result = await callGeminiInteractions(
      { model: 'gemini-4-hydrogen', input: [{ type: 'text', text: 'hi' }] },
      { apiKey: 'bad-key', fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});