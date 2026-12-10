export interface WaveformBudgetInput {
  sizeBytes?: number;
  durationSec?: number;
  sampleRate?: number;
  channels?: number;
}

export interface WaveformBudgetLimits {
  maxCompressedBytes: number;
  maxDurationSec: number;
  maxEstimatedSamples: number;
}

export interface WaveformBudgetResult {
  allowed: boolean;
  reason?: string;
  estimatedSamples?: number;
}

export const DEFAULT_WAVEFORM_LIMITS: WaveformBudgetLimits = {
  // 25 MB compressed transfer ceiling
  maxCompressedBytes: 25 * 1024 * 1024,
  // 10 minutes max decoded timeline (prevents 10MB low-bitrate MP3 exploding to >500MB Float32 PCM)
  maxDurationSec: 600,
  // 57.6M total float32 samples (~230 MB peak decoded PCM ceiling across channels)
  maxEstimatedSamples: 48_000 * 600 * 2,
};

/**
 * Evaluate whether a media file is safe to fetch & decode into Web Audio PCM buffers.
 * Considers compressed size, decoded duration, and estimated total PCM samples before allocating.
 */
export function evaluateWaveformBudget(
  input: WaveformBudgetInput,
  limits: WaveformBudgetLimits = DEFAULT_WAVEFORM_LIMITS,
): WaveformBudgetResult {
  const sizeBytes = Number(input.sizeBytes || 0);
  if (sizeBytes > limits.maxCompressedBytes) {
    return {
      allowed: false,
      reason: `文件体积超过实时波形解码上限 (${Math.round(limits.maxCompressedBytes / (1024 * 1024))} MB)`,
    };
  }

  const durationSec = Number(input.durationSec || 0);
  if (durationSec > limits.maxDurationSec) {
    return {
      allowed: false,
      reason: `媒体时长超过实时波形解码上限 (${Math.round(limits.maxDurationSec / 60)} 分钟)`,
    };
  }

  if (durationSec > 0) {
    const sampleRate = Math.max(8_000, Number(input.sampleRate || 48_000));
    const channels = Math.max(1, Math.min(8, Number(input.channels || 2)));
    const estimatedSamples = Math.ceil(durationSec * sampleRate * channels);
    if (estimatedSamples > limits.maxEstimatedSamples) {
      return {
        allowed: false,
        reason: "解码后采样量超出内存预算，已切换为刻度模式",
        estimatedSamples,
      };
    }
    return { allowed: true, estimatedSamples };
  }

  return { allowed: true };
}
