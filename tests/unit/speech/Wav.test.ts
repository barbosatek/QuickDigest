import { describe, expect, it } from "vitest";
import { UserFacingError } from "../../../src/shared/UserFacingError";
import {
  assertSupportedWavFormat,
  base64ToBytes,
  bytesToBase64,
  encodeAudioBufferToWav,
  encodePcmToWav,
  parseWavHeader,
  startsWithRiffWave,
} from "../../../src/speech/Wav";

describe("Wav", () => {
  it("EncodeAndParseWav_Pcm16Buffer_RoundTripsHeaderAndPayload", () => {
    // Arrange
    const pcm = new Uint8Array([0, 0, 255, 127, 0, 128, 1, 0]);

    // Act
    const wav = encodePcmToWav(pcm, 24_000, 1, 16, 1);
    const parsed = parseWavHeader(wav);

    // Assert
    expect(startsWithRiffWave(wav)).toBe(true);
    expect(parsed).toEqual({
      audioFormat: 1,
      channels: 1,
      sampleRate: 24_000,
      bitsPerSample: 16,
      dataOffset: 44,
      dataLength: 8,
    });
    expect(() => assertSupportedWavFormat(parsed!)).not.toThrow();
    expect(wav.subarray(parsed!.dataOffset)).toEqual(pcm);
  });

  it("ParseWavHeader_NonRiffPayloadContainingAsciiData_ReturnsNull", () => {
    // Arrange (regression for B7c: never misparse arbitrary non-RIFF payloads containing "data")
    const fakePayload = new TextEncoder().encode("not a wav file but contains data inside it");

    // Act & Assert
    expect(startsWithRiffWave(fakePayload)).toBe(false);
    expect(parseWavHeader(fakePayload)).toBeNull();
  });

  it("AssertSupportedWavFormat_UnsupportedCodec_ThrowsUserFacingError", () => {
    // Arrange & Act & Assert
    expect(() =>
      assertSupportedWavFormat({
        audioFormat: 6,
        channels: 1,
        sampleRate: 24_000,
        bitsPerSample: 8,
        dataOffset: 44,
        dataLength: 10,
      }),
    ).toThrow(UserFacingError);
  });

  it("EncodeAudioBufferToWav_StereoFloatSamples_DownmixesToMono16BitWav", () => {
    // Arrange
    const buffer = {
      numberOfChannels: 2,
      length: 3,
      sampleRate: 24_000,
      getChannelData: (c: number) =>
        c === 0 ? new Float32Array([1.0, -1.0, 0]) : new Float32Array([1.0, -1.0, 0]),
    };

    // Act
    const wav = encodeAudioBufferToWav(buffer);
    const parsed = parseWavHeader(wav);

    // Assert
    expect(parsed?.channels).toBe(1);
    expect(parsed?.bitsPerSample).toBe(16);
    expect(parsed?.dataLength).toBe(6);
  });

  it("BytesToBase64AndBase64ToBytes_LargeBufferOver32KB_RoundTripsWithoutStackOverflow", () => {
    // Arrange
    const raw = new Uint8Array(70_000);
    for (let i = 0; i < raw.length; i++) {
      raw[i] = i % 256;
    }

    // Act
    const b64 = bytesToBase64(raw);
    const decoded = base64ToBytes(b64);

    // Assert
    expect(decoded).toEqual(raw);
  });
});
