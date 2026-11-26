import { randomUUID } from 'node:crypto';
import type { TranscriptChunk } from '@second-chair/contracts';
import { hasVoiceActivity } from './wav.js';

const DEFAULT_WINDOW_MS = 3000;
const DEFAULT_SAMPLE_RATE = 16000;
const DEFAULT_VAD_THRESHOLD = 0.008;
const DEFAULT_MAX_TRANSCRIPT_CHUNKS = 200;
const OVERLAP_MS = 300;
const BYTES_PER_SAMPLE = 2;

export interface AudioBufferOptions {
  windowMs?: number;
  sampleRate?: number;
  vadThreshold?: number;
  maxTranscriptChunks?: number;
}

export interface NewTranscriptResult {
  chunks: TranscriptChunk[];
  text: string;
  latestChunkId?: string;
}

/**
 * In-memory per-session ring buffer for raw 16-bit mono PCM audio and rolling transcript chunks.
 * Never persists audio or raw transcripts to disk and explicitly zeroes PCM memory on wipe().
 */
export class SessionAudioBuffer {
  public readonly windowMs: number;
  public readonly sampleRate: number;
  public readonly vadThreshold: number;
  public readonly maxTranscriptChunks: number;

  private readonly windowBytes: number;
  private readonly overlapBytes: number;

  private pendingChunks: Buffer[] = [];
  private pendingBytes = 0;
  private transcripts: TranscriptChunk[] = [];
  private lastSeq: number | undefined;

  constructor(options: AudioBufferOptions = {}) {
    const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    const sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
    const vadThreshold = options.vadThreshold ?? DEFAULT_VAD_THRESHOLD;
    const maxTranscriptChunks = options.maxTranscriptChunks ?? DEFAULT_MAX_TRANSCRIPT_CHUNKS;

    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new RangeError(`windowMs must be a positive number, received ${windowMs}.`);
    }
    if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
      throw new RangeError(`sampleRate must be a positive integer, received ${sampleRate}.`);
    }
    if (!Number.isInteger(maxTranscriptChunks) || maxTranscriptChunks <= 0) {
      throw new RangeError(
        `maxTranscriptChunks must be a positive integer, received ${maxTranscriptChunks}.`,
      );
    }

    this.windowMs = windowMs;
    this.sampleRate = sampleRate;
    this.vadThreshold = vadThreshold;
    this.maxTranscriptChunks = maxTranscriptChunks;

    this.windowBytes = Math.max(BYTES_PER_SAMPLE, this.msToBytes(this.windowMs));
    const desiredOverlap = this.msToBytes(OVERLAP_MS);
    const maxSafeOverlap = Math.floor(this.windowBytes / 2) & ~1;
    this.overlapBytes = Math.min(desiredOverlap, maxSafeOverlap);
  }

  /**
   * Appends incoming PCM bytes strictly in RAM.
   * When buffered audio reaches windowMs, returns the concatenated PCM window and clears pending
   * chunks while retaining a 300 ms overlap tail so words across window boundaries are preserved.
   */
  public appendPcm(chunk: Buffer, seq?: number): Buffer | null {
    if (seq !== undefined) {
      this.lastSeq = seq;
    }

    if (chunk.byteLength === 0) {
      return null;
    }

    const internalCopy = Buffer.from(chunk);
    this.pendingChunks.push(internalCopy);
    this.pendingBytes += internalCopy.byteLength;

    if (this.pendingBytes < this.windowBytes) {
      return null;
    }

    const emitted = Buffer.concat(this.pendingChunks, this.pendingBytes);
    this.zeroPendingPcm();

    if (this.overlapBytes > 0 && emitted.byteLength > this.overlapBytes) {
      const tailStart = emitted.byteLength - this.overlapBytes;
      const overlapTail = Buffer.from(emitted.subarray(tailStart));
      this.pendingChunks.push(overlapTail);
      this.pendingBytes = overlapTail.byteLength;
    }

    return emitted;
  }

  /**
   * Flushes pending PCM immediately if at least minMs of audio is buffered.
   */
  public flushPendingPcm(minMs = 400): Buffer | null {
    const minBytes = minMs <= 0 ? 1 : this.msToBytes(minMs);
    if (this.pendingBytes === 0 || this.pendingBytes < minBytes) {
      return null;
    }

    const flushed = Buffer.concat(this.pendingChunks, this.pendingBytes);
    this.zeroPendingPcm();
    return flushed;
  }

  /**
   * Checks whether a PCM buffer exceeds this session's configured voice activity threshold.
   */
  public isSpeech(pcm: Buffer): boolean {
    return hasVoiceActivity(pcm, this.vadThreshold);
  }

  /**
   * Adds a transcribed utterance to the rolling RAM transcript buffer.
   * Trims whitespace and caps stored chunks at maxTranscriptChunks.
   */
  public addTranscript(text: string, durationMs?: number): TranscriptChunk {
    const trimmed = text.trim();
    const now = Date.now();
    const spanMs =
      durationMs !== undefined && Number.isFinite(durationMs)
        ? Math.max(0, durationMs)
        : this.windowMs;

    const chunk: TranscriptChunk = {
      id: randomUUID(),
      t0: now - spanMs,
      t1: now,
      text: trimmed,
    };

    if (trimmed.length > 0) {
      this.transcripts.push(chunk);
      if (this.transcripts.length > this.maxTranscriptChunks) {
        this.transcripts.splice(0, this.transcripts.length - this.maxTranscriptChunks);
      }
    }

    return { ...chunk };
  }

  /**
   * Returns all transcript chunks ending within the last windowSeconds seconds.
   */
  public getRecentTranscript(windowSeconds = 60): TranscriptChunk[] {
    if (windowSeconds <= 0) {
      return [];
    }

    const cutoff = Date.now() - windowSeconds * 1000;
    return this.transcripts.filter((chunk) => chunk.t1 >= cutoff).map((chunk) => ({ ...chunk }));
  }

  /**
   * Returns recent transcript text joined by single spaces for the last windowSeconds seconds.
   */
  public getRecentTranscriptText(windowSeconds = 60): string {
    return this.getRecentTranscript(windowSeconds)
      .map((chunk) => chunk.text)
      .filter((text) => text.length > 0)
      .join(' ');
  }

  /**
   * Returns transcript chunks added strictly after lastChunkId for incremental consumers.
   */
  public getNewTranscriptSince(lastChunkId?: string): NewTranscriptResult {
    if (this.transcripts.length === 0) {
      return {
        chunks: [],
        text: '',
        latestChunkId: undefined,
      };
    }

    let startIndex = 0;
    if (lastChunkId !== undefined) {
      const foundIndex = this.transcripts.findIndex((chunk) => chunk.id === lastChunkId);
      if (foundIndex !== -1) {
        startIndex = foundIndex + 1;
      }
    }

    const chunks = this.transcripts.slice(startIndex).map((chunk) => ({ ...chunk }));
    const latestChunkId =
      chunks.length > 0
        ? chunks[chunks.length - 1].id
        : this.transcripts[this.transcripts.length - 1].id;

    return {
      chunks,
      text: chunks.map((chunk) => chunk.text).join(' '),
      latestChunkId,
    };
  }

  /**
   * Returns a shallow copy of all currently retained transcript chunks.
   */
  public getAllChunks(): TranscriptChunk[] {
    return this.transcripts.map((chunk) => ({ ...chunk }));
  }

  /**
   * Returns total raw PCM bytes currently buffered in RAM.
   */
  public getPendingBytes(): number {
    return this.pendingBytes;
  }

  /**
   * Returns the most recently observed audio sequence number, if any.
   */
  public getLastSeq(): number | undefined {
    return this.lastSeq;
  }

  /**
   * Overwrites all buffered PCM bytes with zeroes and clears all audio and transcript state from RAM.
   */
  public wipe(): void {
    this.zeroPendingPcm();
    this.transcripts = [];
    this.lastSeq = undefined;
  }

  private zeroPendingPcm(): void {
    for (const buf of this.pendingChunks) {
      buf.fill(0);
    }
    this.pendingChunks = [];
    this.pendingBytes = 0;
  }

  private msToBytes(ms: number): number {
    const rawBytes = Math.floor((this.sampleRate * BYTES_PER_SAMPLE * ms) / 1000);
    return rawBytes & ~1;
  }
}
