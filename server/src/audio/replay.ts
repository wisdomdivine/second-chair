import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PCM_SAMPLE_RATE = 16000;
const PCM_BYTES_PER_SAMPLE = 2;
const DEFAULT_CHUNK_MS = 200;

export interface StreamAudioOptions {
  realtime?: boolean;
  chunkMs?: number;
}

function hasRiffWaveHeader(buf: Buffer): boolean {
  return (
    buf.byteLength >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WAVE'
  );
}

/**
 * Extracts raw PCM payload bytes from a RIFF/WAVE buffer by walking subchunks to the `data` chunk.
 */
export function extractPcmFromWav(wav: Buffer): Buffer {
  if (!hasRiffWaveHeader(wav)) {
    throw new Error('Invalid WAV file. Missing RIFF and WAVE header markers.');
  }

  let offset = 12;
  while (offset + 8 <= wav.byteLength) {
    const chunkId = wav.toString('ascii', offset, offset + 4);
    const chunkSize = wav.readUInt32LE(offset + 4);
    const dataStart = offset + 8;

    if (chunkId === 'data') {
      const dataEnd =
        chunkSize === 0xffffffff
          ? wav.byteLength
          : Math.min(dataStart + chunkSize, wav.byteLength);
      return Buffer.from(wav.subarray(dataStart, dataEnd));
    }

    const paddedSize = chunkSize + (chunkSize % 2);
    const nextOffset = dataStart + paddedSize;
    if (nextOffset <= offset || nextOffset > wav.byteLength) {
      break;
    }
    offset = nextOffset;
  }

  throw new Error('Invalid WAV file. No data chunk was found.');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

/**
 * Streams a `.wav` or raw 16 kHz s16le mono `.pcm` file to the Second Chair audio ingest endpoint.
 * Returns the number of audio chunks sent.
 */
export async function streamAudioFileToServer(
  filePath: string,
  serverUrl: string,
  sessionId: string,
  options: StreamAudioOptions = {},
): Promise<number> {
  const realtime = options.realtime ?? false;
  const chunkMs = options.chunkMs ?? DEFAULT_CHUNK_MS;

  if (!Number.isFinite(chunkMs) || chunkMs <= 0) {
    throw new RangeError(`chunkMs must be a positive number, received ${chunkMs}.`);
  }

  const trimmedServerUrl = serverUrl.trim().replace(/\/+$/, '');
  if (!trimmedServerUrl) {
    throw new Error('Server URL is required.');
  }
  if (!sessionId.trim()) {
    throw new Error('Session ID is required.');
  }

  const rawFile = await readFile(filePath);
  const isWav = extname(filePath).toLowerCase() === '.wav' || hasRiffWaveHeader(rawFile);
  const pcm = isWav ? extractPcmFromWav(rawFile) : rawFile;

  if (pcm.byteLength === 0) {
    return 0;
  }

  const computedChunkBytes = Math.floor((PCM_SAMPLE_RATE * PCM_BYTES_PER_SAMPLE * chunkMs) / 1000);
  const bytesPerChunk = Math.max(PCM_BYTES_PER_SAMPLE, computedChunkBytes & ~1);
  const encodedSessionId = encodeURIComponent(sessionId);

  let seq = 0;
  for (let offset = 0; offset < pcm.byteLength; offset += bytesPerChunk) {
    const end = Math.min(offset + bytesPerChunk, pcm.byteLength);
    const slice = pcm.subarray(offset, end);
    const body = new Uint8Array(slice.byteLength);
    body.set(slice);

    const url = `${trimmedServerUrl}/api/audio?sessionId=${encodedSessionId}&seq=${seq}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
      },
      body,
    });

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).trim().slice(0, 200);
      const suffix = detail ? ` ${detail}` : '';
      throw new Error(
        `Audio chunk ${seq} failed with status ${response.status}.${suffix}`,
      );
    }

    seq += 1;

    if (realtime && end < pcm.byteLength) {
      await sleep(chunkMs);
    }
  }

  return seq;
}

function parseCliArgs(argv: string[]): {
  filePath?: string;
  serverUrl?: string;
  sessionId?: string;
  realtime: boolean;
  chunkMs: number;
} {
  const positional: string[] = [];
  let filePath: string | undefined;
  let serverUrl: string | undefined;
  let sessionId: string | undefined;
  let realtime = false;
  let chunkMs = DEFAULT_CHUNK_MS;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--realtime') {
      realtime = true;
    } else if (arg === '--chunk-ms' && argv[i + 1]) {
      chunkMs = Number(argv[i + 1]);
      i += 1;
    } else if (arg === '--file' && argv[i + 1]) {
      filePath = argv[i + 1];
      i += 1;
    } else if (arg === '--server' && argv[i + 1]) {
      serverUrl = argv[i + 1];
      i += 1;
    } else if (arg === '--session' && argv[i + 1]) {
      sessionId = argv[i + 1];
      i += 1;
    } else {
      positional.push(arg);
    }
  }

  return {
    filePath: filePath ?? positional[0],
    serverUrl: serverUrl ?? positional[1],
    sessionId: sessionId ?? positional[2],
    realtime,
    chunkMs,
  };
}

async function runCli(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.filePath || !args.serverUrl || !args.sessionId) {
    console.error(
      'Usage: tsx src/audio/replay.ts <filePath> <serverUrl> <sessionId> [--realtime] [--chunk-ms 200]',
    );
    process.exitCode = 1;
    return;
  }

  try {
    const sent = await streamAudioFileToServer(args.filePath, args.serverUrl, args.sessionId, {
      realtime: args.realtime,
      chunkMs: args.chunkMs,
    });
    console.log(`Streamed ${sent} audio chunks to ${args.serverUrl} for session ${args.sessionId}.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Replay failed: ${message}`);
    process.exitCode = 1;
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  void runCli();
}
