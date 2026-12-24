import { encodePcmFrame, type AudioChannel } from '@litra/shared';

export function resampleFloat32(
  input: Float32Array,
  inputRate: number,
  targetRate = 16000,
): Float32Array {
  if (inputRate <= 0 || targetRate <= 0) {
    throw new Error('Sample rates must be positive');
  }
  if (inputRate === targetRate) {
    return input;
  }
  const ratio = inputRate / targetRate;
  const outLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    const s0 = input[i0] ?? 0;
    const s1 = input[i1] ?? 0;
    output[i] = s0 * (1 - frac) + s1 * frac;
  }
  return output;
}

export function float32ToInt16Pcm(input: Float32Array): Uint8Array {
  const bytes = new Uint8Array(input.length * 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < input.length; i++) {
    const raw = input[i] ?? 0;
    const clamped = Math.max(-1, Math.min(1, raw));
    const intVal = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, intVal, true);
  }
  return bytes;
}

export function buildPcmWsFrame(
  channel: AudioChannel,
  floatSamples: Float32Array,
  inputSampleRate: number,
): Uint8Array {
  const resampled = resampleFloat32(floatSamples, inputSampleRate, 16000);
  const pcmBytes = float32ToInt16Pcm(resampled);
  return encodePcmFrame(channel, pcmBytes);
}
