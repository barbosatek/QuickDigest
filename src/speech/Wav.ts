import { UserFacingError } from "../shared/UserFacingError";

const BASE64_CHUNK_SIZE = 0x8000;

export interface WavFormat {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataOffset: number;
  dataLength: number;
}

export function startsWithRiffWave(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}

export function parseWavHeader(bytes: Uint8Array): WavFormat | null {
  if (!startsWithRiffWave(bytes)) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let hasFmt = false;

  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
    const size = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;

    if (id === "fmt " && bodyStart + 16 <= bytes.length) {
      audioFormat = view.getUint16(bodyStart, true);
      channels = view.getUint16(bodyStart + 2, true);
      sampleRate = view.getUint32(bodyStart + 4, true);
      bitsPerSample = view.getUint16(bodyStart + 14, true);
      hasFmt = true;
    } else if (id === "data" && hasFmt) {
      return {
        audioFormat,
        channels,
        sampleRate,
        bitsPerSample,
        dataOffset: bodyStart,
        dataLength: size,
      };
    }

    // Chunks are even-byte aligned in RIFF.
    offset = bodyStart + size + (size % 2);
  }
  return null;
}

export function assertSupportedWavFormat(format: WavFormat): void {
  const isPcm16 = format.audioFormat === 1 && format.bitsPerSample === 16;
  const isFloat32 = format.audioFormat === 3 && format.bitsPerSample === 32;
  if ((!isPcm16 && !isFloat32) || format.channels < 1 || format.sampleRate < 8000) {
    throw new UserFacingError(
      `Unsupported WAV audio format (codec ${format.audioFormat}, ${format.bitsPerSample}-bit).`,
    );
  }
}

export function encodePcmToWav(
  pcmBytes: Uint8Array,
  sampleRate: number,
  channels: number,
  bitsPerSample: number,
  audioFormat = 1,
): Uint8Array {
  const header = new Uint8Array(44 + pcmBytes.length);
  const view = new DataView(header.buffer);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;

  header.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, 36 + pcmBytes.length, true);
  header.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  header.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt 
  view.setUint32(16, 16, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  header.set([0x64, 0x61, 0x74, 0x61], 36); // data
  view.setUint32(40, pcmBytes.length, true);
  header.set(pcmBytes, 44);
  return header;
}

export interface AudioBufferLike {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export function encodeAudioBufferToWav(buffer: AudioBufferLike): Uint8Array {
  const channels = Math.max(1, buffer.numberOfChannels);
  const length = buffer.length;
  const pcm = new Uint8Array(length * 2);
  const view = new DataView(pcm.buffer);
  const channelData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    channelData.push(buffer.getChannelData(c));
  }
  for (let i = 0; i < length; i++) {
    let sample = 0;
    for (let c = 0; c < channels; c++) {
      sample += channelData[c][i];
    }
    sample = Math.max(-1, Math.min(1, sample / channels));
    const int16 = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }
  return encodePcmToWav(pcm, buffer.sampleRate, 1, 16, 1);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + BASE64_CHUNK_SIZE, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
