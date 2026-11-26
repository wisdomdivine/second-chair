// Browser microphone capture downsampled to 16 kHz 16-bit s16le mono PCM
// Matches the exact format emitted by Even Realities G2 glasses hardware.

export interface BrowserMicHandle {
  stop(): void;
}

const TARGET_SAMPLE_RATE = 16000;

export async function startBrowserMic(callbacks: {
  onPcmChunk: (pcm: Uint8Array) => void;
  onAudioLevel: (level: number) => void;
}): Promise<BrowserMicHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone access is not available in this browser.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(stream);
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);

  const ratio = audioCtx.sampleRate / TARGET_SAMPLE_RATE;

  processor.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);

    // Compute normalized RMS level for visual listening indicator
    let sumSq = 0;
    for (let i = 0; i < input.length; i += 1) {
      sumSq += input[i] * input[i];
    }
    const rms = Math.sqrt(sumSq / input.length);
    callbacks.onAudioLevel(Math.min(1, rms * 5));

    // Downsample to 16 kHz and encode to s16le PCM
    const outLength = Math.floor(input.length / ratio);
    const buffer = new ArrayBuffer(outLength * 2);
    const view = new DataView(buffer);

    for (let i = 0; i < outLength; i += 1) {
      const idx = Math.floor(i * ratio);
      const clamped = Math.max(-1, Math.min(1, input[idx] ?? 0));
      const sample = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      view.setInt16(i * 2, Math.round(sample), true);
    }

    callbacks.onPcmChunk(new Uint8Array(buffer));
  };

  source.connect(processor);
  processor.connect(audioCtx.destination);

  return {
    stop() {
      processor.disconnect();
      source.disconnect();
      for (const track of stream.getTracks()) {
        track.stop();
      }
      void audioCtx.close();
      callbacks.onAudioLevel(0);
    },
  };
}
