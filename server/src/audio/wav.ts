const RIFF_HEADER_BYTES = 44;
const PCM_AUDIO_FORMAT = 1;
const BITS_PER_SAMPLE = 16;
const BYTES_PER_SAMPLE = BITS_PER_SAMPLE / 8;
const MIN_VAD_BYTES = 320;
const INT16_SCALE = 32768;

/**
 * Wraps raw 16-bit signed little-endian PCM bytes in a canonical 44-byte RIFF/WAVE header.
 */
export function wrapPcm16ToWav(pcm: Buffer, sampleRate = 16000, channels = 1): Buffer {
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`Sample rate must be a positive integer, received ${sampleRate}.`);
  }
  if (!Number.isInteger(channels) || channels <= 0) {
    throw new RangeError(`Channels must be a positive integer, received ${channels}.`);
  }

  const dataSize = pcm.byteLength;
  const blockAlign = channels * BYTES_PER_SAMPLE;
  const byteRate = sampleRate * blockAlign;
  const wav = Buffer.allocUnsafe(RIFF_HEADER_BYTES + dataSize);

  wav.write('RIFF', 0, 4, 'ascii');
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8, 4, 'ascii');
  wav.write('fmt ', 12, 4, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(PCM_AUDIO_FORMAT, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(byteRate, 28);
  wav.writeUInt16LE(blockAlign, 32);
  wav.writeUInt16LE(BITS_PER_SAMPLE, 34);
  wav.write('data', 36, 4, 'ascii');
  wav.writeUInt32LE(dataSize, 40);

  if (dataSize > 0) {
    pcm.copy(wav, RIFF_HEADER_BYTES);
  }

  return wav;
}

/**
 * Computes normalized root-mean-square energy in [0, 1] from 16-bit s16le PCM samples.
 */
export function computeRmsEnergy(pcm: Buffer): number {
  const sampleCount = Math.floor(pcm.byteLength / BYTES_PER_SAMPLE);
  if (sampleCount === 0) {
    return 0;
  }

  let sumSquares = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const normalized = pcm.readInt16LE(i * BYTES_PER_SAMPLE) / INT16_SCALE;
    sumSquares += normalized * normalized;
  }

  const rms = Math.sqrt(sumSquares / sampleCount);
  return rms > 1 ? 1 : rms;
}

/**
 * Energy-based voice activity check. Requires at least 320 bytes (10 ms at 16 kHz mono 16-bit)
 * and RMS energy strictly above the threshold.
 */
export function hasVoiceActivity(pcm: Buffer, threshold = 0.008): boolean {
  if (pcm.byteLength < MIN_VAD_BYTES) {
    return false;
  }

  return computeRmsEnergy(pcm) > threshold;
}
