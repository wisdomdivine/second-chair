import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionAudioBuffer } from './buffer.js';
import { extractPcmFromWav, streamAudioFileToServer } from './replay.js';
import { sanitizeTranscriptText, transcribePcm } from './stt.js';
import { computeRmsEnergy, hasVoiceActivity, wrapPcm16ToWav } from './wav.js';

function createSineWavePcm(
  durationMs: number,
  frequencyHz = 440,
  amplitude = 0.5,
  sampleRate = 16000,
): Buffer {
  const sampleCount = Math.floor((sampleRate * durationMs) / 1000);
  const buf = Buffer.alloc(sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    const value = Math.sin((2 * Math.PI * frequencyHz * i) / sampleRate) * amplitude * 32767;
    buf.writeInt16LE(Math.round(value), i * 2);
  }
  return buf;
}

function createFilledPcm(byteLength: number, fillByte: number): Buffer {
  const buf = Buffer.alloc(byteLength);
  buf.fill(fillByte);
  return buf;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('wav utilities', () => {
  it('wraps 16-bit mono PCM in a valid 44-byte RIFF/WAVE header', () => {
    const pcm = createSineWavePcm(100, 440, 0.5, 16000);
    const wav = wrapPcm16ToWav(pcm, 16000, 1);

    expect(wav.byteLength).toBe(44 + pcm.byteLength);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + pcm.byteLength);
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.toString('ascii', 12, 16)).toBe('fmt ');
    expect(wav.readUInt32LE(16)).toBe(16);
    expect(wav.readUInt16LE(20)).toBe(1);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt32LE(28)).toBe(32000);
    expect(wav.readUInt16LE(32)).toBe(2);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(pcm.byteLength);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });

  it('computes header rates accurately for custom sample rate and stereo channels', () => {
    const pcm = Buffer.alloc(400);
    const wav = wrapPcm16ToWav(pcm, 48000, 2);

    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.readUInt32LE(24)).toBe(48000);
    expect(wav.readUInt32LE(28)).toBe(192000);
    expect(wav.readUInt16LE(32)).toBe(4);
    expect(wav.readUInt32LE(40)).toBe(400);
  });

  it('computes RMS energy accurately on silence, sine waves, and full-scale signal', () => {
    expect(computeRmsEnergy(Buffer.alloc(0))).toBe(0);
    expect(computeRmsEnergy(Buffer.alloc(3200))).toBe(0);

    const halfSine = createSineWavePcm(500, 440, 0.5, 16000);
    expect(computeRmsEnergy(halfSine)).toBeCloseTo(0.5 / Math.SQRT2, 3);

    const fullSine = createSineWavePcm(500, 440, 1.0, 16000);
    expect(computeRmsEnergy(fullSine)).toBeCloseTo(1.0 / Math.SQRT2, 3);

    const maxNegative = Buffer.alloc(64);
    for (let i = 0; i < 32; i += 1) {
      maxNegative.writeInt16LE(-32768, i * 2);
    }
    expect(computeRmsEnergy(maxNegative)).toBe(1);
  });

  it('enforces minimum byte length and energy threshold for voice activity detection', () => {
    const silence = Buffer.alloc(3200);
    expect(hasVoiceActivity(silence)).toBe(false);

    const tooShortLoud = createSineWavePcm(5, 440, 1.0, 16000); // 160 bytes < 320
    expect(tooShortLoud.byteLength).toBeLessThan(320);
    expect(hasVoiceActivity(tooShortLoud)).toBe(false);

    const quietSpeech = createSineWavePcm(100, 440, 0.005, 16000); // RMS ~0.0035 < 0.008
    expect(hasVoiceActivity(quietSpeech, 0.008)).toBe(false);
    expect(hasVoiceActivity(quietSpeech, 0.002)).toBe(true);

    const normalSpeech = createSineWavePcm(100, 440, 0.2, 16000); // RMS ~0.141 > 0.008
    expect(hasVoiceActivity(normalSpeech)).toBe(true);
  });
});

describe('stt client and hallucination filter', () => {
  it('filters known Whisper silence hallucination artifacts while preserving real speech', () => {
    expect(sanitizeTranscriptText('[BLANK_AUDIO]')).toBe('');
    expect(sanitizeTranscriptText('Thank you.')).toBe('');
    expect(sanitizeTranscriptText('Thanks for watching.')).toBe('');
    expect(sanitizeTranscriptText('you')).toBe('');
    expect(sanitizeTranscriptText('...')).toBe('');
    expect(sanitizeTranscriptText('  [BLANK_AUDIO]  We ship Friday.  ')).toBe('We ship Friday.');
    expect(
      sanitizeTranscriptText('Thank you for sending the pricing deck, I will review it Friday.'),
    ).toBe('Thank you for sending the pricing deck, I will review it Friday.');
  });

  it('throws a clear human-readable error when no API key is configured', async () => {
    const pcm = createSineWavePcm(200);
    await expect(transcribePcm(pcm, {})).rejects.toThrow(/Groq or OpenAI API key/i);
  });

  it('calls Groq Whisper with WAV FormData and falls back to OpenAI when Groq fails', async () => {
    const pcm = createSineWavePcm(250);
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ text: 'I will send the deck Friday.' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const groqResult = await transcribePcm(pcm, {
      groqApiKey: 'gsk_test_key',
      openaiApiKey: 'sk_test_key',
      language: 'en',
    });

    expect(groqResult.provider).toBe('groq');
    expect(groqResult.text).toBe('I will send the deck Friday.');
    expect(groqResult.latencyMs).toBeGreaterThanOrEqual(0);

    const [groqUrl, groqInit] = fetchMock.mock.calls[0];
    expect(groqUrl).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    const groqForm = groqInit?.body as FormData;
    expect(groqForm.get('model')).toBe('whisper-large-v3-turbo');
    expect(groqForm.get('response_format')).toBe('json');
    expect(groqForm.get('temperature')).toBe('0');
    expect(groqForm.get('language')).toBe('en');
    const uploadedFile = groqForm.get('file') as Blob;
    const uploadedBytes = Buffer.from(await uploadedFile.arrayBuffer());
    expect(uploadedBytes.toString('ascii', 0, 4)).toBe('RIFF');
    expect(uploadedBytes.byteLength).toBe(44 + pcm.byteLength);

    fetchMock.mockResolvedValueOnce(new Response('Upstream overloaded', { status: 503 }));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ text: 'Thank you.' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const fallbackResult = await transcribePcm(pcm, {
      groqApiKey: 'gsk_test_key',
      openaiApiKey: 'sk_test_key',
    });

    expect(fallbackResult.provider).toBe('openai');
    expect(fallbackResult.text).toBe('');
    const [openaiUrl, openaiInit] = fetchMock.mock.calls[2];
    expect(openaiUrl).toBe('https://api.openai.com/openai/v1/audio/transcriptions');
    const openaiForm = openaiInit?.body as FormData;
    expect(openaiForm.get('model')).toBe('whisper-1');
  });
});

describe('SessionAudioBuffer', () => {
  it('emits 3-second windows and retains a 300 ms overlap tail for the next window', () => {
    const buffer = new SessionAudioBuffer();

    const sec1 = createFilledPcm(32000, 0x11);
    const sec2 = createFilledPcm(32000, 0x22);
    const sec3Head = createFilledPcm(22400, 0x33);
    const sec3Tail = createFilledPcm(9600, 0x44); // final 300 ms
    const sec3 = Buffer.concat([sec3Head, sec3Tail]);

    expect(buffer.appendPcm(sec1, 0)).toBeNull();
    expect(buffer.getPendingBytes()).toBe(32000);

    expect(buffer.appendPcm(sec2, 1)).toBeNull();
    expect(buffer.getPendingBytes()).toBe(64000);

    const firstWindow = buffer.appendPcm(sec3, 2);
    expect(firstWindow).not.toBeNull();
    expect(firstWindow!.byteLength).toBe(96000);
    expect(firstWindow!.subarray(0, 32000).equals(sec1)).toBe(true);
    expect(firstWindow!.subarray(86400, 96000).equals(sec3Tail)).toBe(true);

    // 300 ms overlap tail (9600 bytes) remains buffered in RAM
    expect(buffer.getPendingBytes()).toBe(9600);

    // Default flush threshold is 400 ms (12800 bytes), so overlap tail alone does not flush
    expect(buffer.flushPendingPcm()).toBeNull();

    // Appending 2.7 seconds (86400 bytes) completes the second 3.0-second window (9600 + 86400)
    const nextAudio = createFilledPcm(86400, 0x55);
    const secondWindow = buffer.appendPcm(nextAudio, 3);
    expect(secondWindow).not.toBeNull();
    expect(secondWindow!.byteLength).toBe(96000);
    expect(secondWindow!.subarray(0, 9600).equals(sec3Tail)).toBe(true);
    expect(secondWindow!.subarray(9600).equals(nextAudio)).toBe(true);
    expect(buffer.getPendingBytes()).toBe(9600);
  });

  it('flushes pending PCM when buffered audio meets minMs', () => {
    const buffer = new SessionAudioBuffer();
    const shortChunk = createFilledPcm(6400, 0x1a); // 200 ms
    buffer.appendPcm(shortChunk);
    expect(buffer.flushPendingPcm(400)).toBeNull();

    const moreAudio = createFilledPcm(6400, 0x2b); // total 400 ms (12800 bytes)
    buffer.appendPcm(moreAudio);
    const flushed = buffer.flushPendingPcm(400);
    expect(flushed).not.toBeNull();
    expect(flushed!.byteLength).toBe(12800);
    expect(buffer.getPendingBytes()).toBe(0);
    expect(buffer.flushPendingPcm(0)).toBeNull();
  });

  it('retrieves rolling transcript windows and enforces maxTranscriptChunks cap', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-26T12:00:00.000Z'));

    const buffer = new SessionAudioBuffer({ maxTranscriptChunks: 3 });

    const c1 = buffer.addTranscript('  First remark about Q4 targets.  ', 3000);
    expect(c1.text).toBe('First remark about Q4 targets.');
    expect(c1.t1 - c1.t0).toBe(3000);
    expect(c1.id).toMatch(/^[0-9a-f-]{36}$/i);

    vi.advanceTimersByTime(40_000);
    buffer.addTranscript('Second remark about vendor pricing.', 2500);

    vi.advanceTimersByTime(30_000); // now +70s from c1, +30s from c2
    buffer.addTranscript('Third remark about launch date.', 2000);

    const recent60 = buffer.getRecentTranscript(60);
    expect(recent60.map((c) => c.text)).toEqual([
      'Second remark about vendor pricing.',
      'Third remark about launch date.',
    ]);
    expect(buffer.getRecentTranscriptText(60)).toBe(
      'Second remark about vendor pricing. Third remark about launch date.',
    );

    // Adding a 4th chunk evicts the oldest due to maxTranscriptChunks = 3
    vi.advanceTimersByTime(5_000);
    buffer.addTranscript('Fourth remark confirming next steps.', 2000);
    expect(buffer.getAllChunks().map((c) => c.text)).toEqual([
      'Second remark about vendor pricing.',
      'Third remark about launch date.',
      'Fourth remark confirming next steps.',
    ]);
  });

  it('supports incremental getNewTranscriptSince cursors including no-op and evicted cursors', () => {
    const buffer = new SessionAudioBuffer({ maxTranscriptChunks: 2 });

    expect(buffer.getNewTranscriptSince()).toEqual({
      chunks: [],
      text: '',
      latestChunkId: undefined,
    });

    const first = buffer.addTranscript('Alice asked about Q3 churn.');
    const second = buffer.addTranscript('I will share the updated sheet Monday.');

    const initial = buffer.getNewTranscriptSince();
    expect(initial.chunks.map((c) => c.id)).toEqual([first.id, second.id]);
    expect(initial.text).toBe(
      'Alice asked about Q3 churn. I will share the updated sheet Monday.',
    );
    expect(initial.latestChunkId).toBe(second.id);

    // Calling again with latest cursor yields no chunks while retaining latestChunkId
    const unchanged = buffer.getNewTranscriptSince(initial.latestChunkId);
    expect(unchanged.chunks).toEqual([]);
    expect(unchanged.text).toBe('');
    expect(unchanged.latestChunkId).toBe(second.id);

    // Adding a third chunk evicts `first`, so polling from `second.id` returns only `third`
    const third = buffer.addTranscript('Bob agreed to review the draft.');
    const incremental = buffer.getNewTranscriptSince(second.id);
    expect(incremental.chunks.map((c) => c.id)).toEqual([third.id]);
    expect(incremental.text).toBe('Bob agreed to review the draft.');
    expect(incremental.latestChunkId).toBe(third.id);

    // Polling with evicted `first.id` returns all currently retained chunks
    const afterEviction = buffer.getNewTranscriptSince(first.id);
    expect(afterEviction.chunks.map((c) => c.id)).toEqual([second.id, third.id]);
    expect(afterEviction.latestChunkId).toBe(third.id);
  });

  it('zeroes buffered PCM memory with .fill(0) and clears all state on wipe()', () => {
    const buffer = new SessionAudioBuffer();
    buffer.appendPcm(createFilledPcm(16000, 0x7f), 0);
    buffer.appendPcm(createFilledPcm(16000, 0x5a), 1);
    buffer.addTranscript('Confidential board discussion.');

    const fillSpy = vi.spyOn(Buffer.prototype, 'fill');

    buffer.wipe();

    const zeroCalls = fillSpy.mock.calls.filter(([value]) => value === 0);
    expect(zeroCalls.length).toBeGreaterThanOrEqual(2);
    expect(buffer.getPendingBytes()).toBe(0);
    expect(buffer.flushPendingPcm(0)).toBeNull();
    expect(buffer.getAllChunks()).toEqual([]);
    expect(buffer.getRecentTranscript(3600)).toEqual([]);
    expect(buffer.getNewTranscriptSince()).toEqual({
      chunks: [],
      text: '',
      latestChunkId: undefined,
    });
  });
});

describe('replay utility', () => {
  it('extracts PCM cleanly from standard WAV files and WAV files with extra metadata chunks', () => {
    const pcm = createSineWavePcm(100, 880, 0.4, 16000);
    const standardWav = wrapPcm16ToWav(pcm, 16000, 1);
    expect(extractPcmFromWav(standardWav).equals(pcm)).toBe(true);

    // Insert a JUNK chunk between fmt and data chunks
    const junkPayload = Buffer.from('extra-meta!', 'ascii'); // odd length (11 bytes) -> padded to 12
    const junkChunk = Buffer.alloc(8 + 12);
    junkChunk.write('JUNK', 0, 4, 'ascii');
    junkChunk.writeUInt32LE(junkPayload.byteLength, 4);
    junkPayload.copy(junkChunk, 8);

    const fmtAndRiff = standardWav.subarray(0, 36);
    const dataSection = standardWav.subarray(36);
    const wavWithJunk = Buffer.concat([fmtAndRiff, junkChunk, dataSection]);
    wavWithJunk.writeUInt32LE(wavWithJunk.byteLength - 8, 4);

    expect(extractPcmFromWav(wavWithJunk).equals(pcm)).toBe(true);
  });

  it('streams WAV and raw PCM files in chunks to /api/audio with octet-stream headers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'second-chair-audio-'));
    try {
      const pcm = createSineWavePcm(500, 440, 0.5, 16000); // 16000 bytes
      const wavPath = join(dir, 'meeting.wav');
      const pcmPath = join(dir, 'meeting.pcm');
      await writeFile(wavPath, wrapPcm16ToWav(pcm, 16000, 1));
      await writeFile(pcmPath, pcm);

      const receivedWavChunks: Buffer[] = [];
      const seenUrls: string[] = [];
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        seenUrls.push(String(input));
        const headers = init?.headers as Record<string, string>;
        expect(headers['Content-Type']).toBe('application/octet-stream');
        receivedWavChunks.push(Buffer.from(init?.body as Uint8Array));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      });

      const wavChunksSent = await streamAudioFileToServer(
        wavPath,
        'http://localhost:3001/',
        'sess 42',
        { realtime: false, chunkMs: 200 },
      );

      // 500 ms at 200 ms/chunk = 3 chunks (6400 + 6400 + 3200 bytes)
      expect(wavChunksSent).toBe(3);
      expect(seenUrls).toEqual([
        'http://localhost:3001/api/audio?sessionId=sess%2042&seq=0',
        'http://localhost:3001/api/audio?sessionId=sess%2042&seq=1',
        'http://localhost:3001/api/audio?sessionId=sess%2042&seq=2',
      ]);
      expect(Buffer.concat(receivedWavChunks).equals(pcm)).toBe(true);

      fetchMock.mockClear();
      const receivedPcmChunks: Buffer[] = [];
      fetchMock.mockImplementation(async (_input, init) => {
        receivedPcmChunks.push(Buffer.from(init?.body as Uint8Array));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      });

      const pcmChunksSent = await streamAudioFileToServer(
        pcmPath,
        'http://localhost:3001',
        'sess-raw',
        { realtime: false, chunkMs: 250 },
      );

      expect(pcmChunksSent).toBe(2);
      expect(Buffer.concat(receivedPcmChunks).equals(pcm)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
