import {
  BufferTarget,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
  canEncodeVideo,
} from 'mediabunny';
import type { ExportOptions, ExportResult } from '../types';

export type ExportCodec = 'avc' | 'vp9' | 'av1' | 'vp8';

export interface ExportTuning {
  codec?: ExportCodec;
  fastStart?: 'in-memory' | 'reserve';
}

interface Plan {
  codec: ExportCodec;
  extension: 'mp4' | 'webm';
}

interface Job {
  options: ExportOptions;
  width: number;
  height: number;
  fps: number;
  total: number;
  bitrate: number;
  fastStart: 'in-memory' | 'reserve';
}

const PLANS: Plan[] = [
  { codec: 'avc', extension: 'mp4' },
  { codec: 'vp9', extension: 'webm' },
  { codec: 'av1', extension: 'webm' },
  { codec: 'vp8', extension: 'webm' },
];

const REFERENCE_BITRATE = 16_000_000;
const REFERENCE_PIXELS = 1080 * 1920;
const IN_MEMORY_LIMIT_BYTES = 400 * 1024 * 1024;
const YIELD_INTERVAL_MS = 48;

class RenderFailure extends Error {
  readonly reason: unknown;

  constructor(reason: unknown) {
    super('renderFrame failed');
    this.reason = reason;
  }
}

function evenSize(value: number): number {
  const whole = Math.max(2, Math.floor(value));
  return whole - (whole % 2);
}

function defaultBitrate(width: number, height: number, fps: number): number {
  const pixels = (width * height) / REFERENCE_PIXELS;
  const motion = Math.max(0.6, 1 + (fps / 30 - 1) * 0.5);
  return Math.round(Math.min(80_000_000, Math.max(1_500_000, REFERENCE_BITRATE * pixels * motion)));
}

function abortError(): DOMException {
  return new DOMException('The export was aborted.', 'AbortError');
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

function createConformer(width: number, height: number): (canvas: HTMLCanvasElement) => HTMLCanvasElement {
  let staging: HTMLCanvasElement | null = null;
  let context: CanvasRenderingContext2D | null = null;
  return (canvas) => {
    if (canvas.width === width && canvas.height === height) return canvas;
    if (!staging || !context) {
      staging = document.createElement('canvas');
      staging.width = width;
      staging.height = height;
      context = staging.getContext('2d', { alpha: false });
      if (!context) throw new Error('Unable to create a 2D canvas for export.');
    }
    const cropOnly = canvas.width - width >= 0 && canvas.width - width <= 1 && canvas.height - height >= 0 && canvas.height - height <= 1;
    context.fillStyle = '#000000';
    context.fillRect(0, 0, width, height);
    if (cropOnly) context.drawImage(canvas, 0, 0);
    else context.drawImage(canvas, 0, 0, width, height);
    return staging;
  };
}

async function encodeWith(plan: Plan, job: Job): Promise<ExportResult> {
  const { options, width, height, fps, total, bitrate } = job;
  const target = new BufferTarget();
  const format =
    plan.extension === 'mp4' ? new Mp4OutputFormat({ fastStart: job.fastStart }) : new WebMOutputFormat();
  const output = new Output({ format, target });
  let codec = '';
  const source = new VideoSampleSource({
    codec: plan.codec,
    quality: new Quality({ bitrate, bitrateMode: 'variable' }),
    keyFrameInterval: 1,
    latencyMode: 'quality',
    alpha: 'discard',
    onEncoderConfig: (config) => {
      codec = config.codec;
    },
  });
  output.addVideoTrack(source, { frameRate: fps, maximumPacketCount: total });
  const conform = createConformer(width, height);
  const keyFrameEvery = Math.max(1, Math.floor(fps));
  const frameDuration = 1 / fps;
  const aborted = (): boolean => options.signal?.aborted === true;
  try {
    if (aborted()) throw abortError();
    await output.start();
    let lastYield = performance.now();
    for (let index = 0; index < total; index += 1) {
      if (aborted()) throw abortError();
      let canvas: HTMLCanvasElement;
      try {
        canvas = await options.renderFrame(index / fps, index);
      } catch (error) {
        throw new RenderFailure(error);
      }
      if (aborted()) throw abortError();
      const sample = new VideoSample(conform(canvas), { timestamp: index / fps, duration: frameDuration });
      try {
        await source.add(sample, { keyFrame: index % keyFrameEvery === 0 });
      } finally {
        sample.close();
      }
      options.onProgress?.(index + 1, total);
      if (performance.now() - lastYield >= YIELD_INTERVAL_MS) {
        await nextTask();
        lastYield = performance.now();
      }
    }
    if (aborted()) throw abortError();
    await output.finalize();
  } catch (error) {
    if (output.state !== 'finalized' && output.state !== 'canceled') {
      await output.cancel().catch(() => undefined);
    }
    throw error;
  }
  const buffer = target.buffer;
  if (!buffer) throw new Error('The encoder produced no data.');
  const mimeType = format.mimeType;
  return { blob: new Blob([buffer], { type: mimeType }), mimeType, extension: plan.extension, codec: codec || plan.codec };
}

export async function exportVideo(options: ExportOptions, tuning: ExportTuning = {}): Promise<ExportResult> {
  const { fps, duration } = options;
  if (!Number.isFinite(fps) || fps <= 0) throw new TypeError('fps must be a positive number.');
  if (!Number.isFinite(duration) || duration < 0) throw new TypeError('duration must be a non-negative number.');
  if (!(options.width >= 1) || !(options.height >= 1)) throw new TypeError('width and height must be at least 1.');
  if (options.signal?.aborted) throw abortError();
  const width = evenSize(options.width);
  const height = evenSize(options.height);
  const total = Math.max(1, Math.round(duration * fps));
  const requested = options.bitrate;
  const bitrate =
    requested !== undefined && Number.isFinite(requested) && requested > 0
      ? Math.round(requested)
      : defaultBitrate(width, height, fps);
  const estimatedBytes = (bitrate * (total / fps)) / 8;
  const fastStart = tuning.fastStart ?? (estimatedBytes > IN_MEMORY_LIMIT_BYTES ? 'reserve' : 'in-memory');
  const job: Job = { options, width, height, fps, total, bitrate, fastStart };
  const plans = tuning.codec ? PLANS.filter((plan) => plan.codec === tuning.codec) : PLANS;
  let failure: unknown = null;
  for (const plan of plans) {
    const supported = await canEncodeVideo(plan.codec, {
      width,
      height,
      quality: new Quality({ bitrate, bitrateMode: 'variable' }),
      frameRate: fps,
    }).catch(() => false);
    if (options.signal?.aborted) throw abortError();
    if (!supported) continue;
    try {
      return await encodeWith(plan, job);
    } catch (error) {
      if (isAbort(error) || options.signal?.aborted) throw isAbort(error) ? error : abortError();
      if (error instanceof RenderFailure) throw error.reason;
      failure = error;
    }
  }
  if (failure) throw failure;
  throw new Error('This browser cannot encode video (H.264, VP9, AV1 and VP8 are all unavailable).');
}
