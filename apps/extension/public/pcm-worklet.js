class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    this.chunkSamples = 3200; // 200ms @ 16kHz
    this.pending = [];
    this.pendingLength = 0;
  }

  resample(input, inRate, outRate) {
    if (inRate === outRate) return input;
    const ratio = inRate / outRate;
    const outLength = Math.floor(input.length / ratio);
    const output = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const srcIdx = i * ratio;
      const i0 = Math.floor(srcIdx);
      const i1 = Math.min(input.length - 1, i0 + 1);
      const frac = srcIdx - i0;
      output[i] = input[i0] * (1 - frac) + input[i1] * frac;
    }
    return output;
  }

  process(inputs) {
    const channelData = inputs[0]?.[0];
    if (!channelData || channelData.length === 0) return true;

    const resampled = this.resample(channelData, sampleRate, this.targetSampleRate);
    this.pending.push(resampled);
    this.pendingLength += resampled.length;

    if (this.pendingLength >= this.chunkSamples) {
      const int16 = new Int16Array(this.pendingLength);
      let offset = 0;
      for (const arr of this.pending) {
        for (let i = 0; i < arr.length; i++) {
          const s = Math.max(-1, Math.min(1, arr[i]));
          int16[offset++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
      }
      this.port.postMessage(int16.buffer, [int16.buffer]);
      this.pending = [];
      this.pendingLength = 0;
    }

    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
