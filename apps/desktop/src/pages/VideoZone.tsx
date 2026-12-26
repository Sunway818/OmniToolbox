import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Forward, Loader2, Scissors } from "lucide-react";
import {
  compressVideos,
  convertVideos,
  trimVideo,
  UploadedFile,
  videoToGif,
} from "../api/client";
import { FileDropzone, type FilesStateUpdate } from "../components/FileDropzone";
import { JobStatusPanel } from "../components/JobStatusPanel";
import { formatSecToHms } from "../components/preview/InlineAudioPlayer";
import { GlassStage } from "../components/ui/GlassStage";
import { MacSelect } from "../components/ui/MacSelect";
import { MacToggle } from "../components/ui/MacToggle";
import { useAppStore } from "../stores/useAppStore";
import { validateTimeRange } from "../utils/validators";
import { TrimTimelineModal } from "../workflow/TrimTimelineModal";

const EMPTY_FILES: UploadedFile[] = [];
const EMPTY_TASK_IDS: string[] = [];

const VIDEO_BUCKET_LABELS: { bucket: string; label: string }[] = [
  { bucket: "video:video-compress", label: "视频压缩瘦身" },
  { bucket: "video:video-trim", label: "视频精准裁剪" },
  { bucket: "video:video-convert", label: "视频格式互转" },
  { bucket: "video:video-gif", label: "视频转高清 GIF" },
  { bucket: "audio:audio-extract", label: "视频提音" },
];

export type VideoZoneId =
  | "video-compress"
  | "video-trim"
  | "video-convert"
  | "video-gif";

interface VideoZoneProps {
  zone: VideoZoneId;
}

export const VideoZone: React.FC<VideoZoneProps> = ({ zone }) => {
  const bucket = `video:${zone}`;
  const enqueueTasks = useAppStore((s) => s.enqueueTasks);
  const health = useAppStore((s) => s.health);
  const zoneFiles = useAppStore((s) => s.zoneFiles);
  const files = useAppStore((s) => s.zoneFiles[bucket] ?? EMPTY_FILES);
  const recentTaskIds = useAppStore(
    (s) => s.zoneRecentTaskIds[bucket] ?? EMPTY_TASK_IDS,
  );
  const savedParams = useAppStore((s) => s.zoneParams[bucket]);
  const setZoneFiles = useAppStore((s) => s.setZoneFiles);
  const setZoneRecentTaskIds = useAppStore((s) => s.setZoneRecentTaskIds);
  const patchZoneParams = useAppStore((s) => s.patchZoneParams);

  const setFiles = useCallback(
    (next: FilesStateUpdate) => setZoneFiles(bucket, next),
    [bucket, setZoneFiles],
  );
  const setRecentTaskIds = useCallback(
    (ids: string[]) => setZoneRecentTaskIds(bucket, ids),
    [bucket, setZoneRecentTaskIds],
  );

  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Compress
  const [preset, setPreset] = useState<
    "wechat" | "light" | "balanced" | "high" | "custom"
  >(
    (savedParams?.preset as
      | "wechat"
      | "light"
      | "balanced"
      | "high"
      | "custom") || "balanced",
  );
  const [resolution, setResolution] = useState<
    "original" | "1080p" | "720p" | "480p"
  >(
    (savedParams?.resolution as "original" | "1080p" | "720p" | "480p") ||
      "original",
  );
  const [crf, setCrf] = useState(
    typeof savedParams?.crf === "number" ? savedParams.crf : 26,
  );

  // Trim & GIF range (auto-syncs to real video duration when loaded instead of hardcoded 00:00:10)
  const [startTime, setStartTime] = useState(
    typeof savedParams?.startTime === "string"
      ? savedParams.startTime
      : "00:00:00",
  );
  const [endTime, setEndTime] = useState(
    typeof savedParams?.endTime === "string"
      ? savedParams.endTime
      : "",
  );
  const [losslessTrim, setLosslessTrim] = useState(
    typeof savedParams?.losslessTrim === "boolean"
      ? savedParams.losslessTrim
      : false,
  );
  const [timelineOpen, setTimelineOpen] = useState(false);
  const lastTimedFileIdRef = useRef<string | null>(null);

  // Convert
  const [targetFormat, setTargetFormat] = useState<
    "mp4" | "mov" | "mkv" | "webm"
  >(
    (savedParams?.targetFormat as "mp4" | "mov" | "mkv" | "webm") || "mp4",
  );
  const [muteAudio, setMuteAudio] = useState(
    typeof savedParams?.muteAudio === "boolean" ? savedParams.muteAudio : false,
  );

  // GIF
  const [gifFps, setGifFps] = useState(
    typeof savedParams?.gifFps === "number" ? savedParams.gifFps : 12,
  );
  const [gifWidth, setGifWidth] = useState(
    typeof savedParams?.gifWidth === "number" ? savedParams.gifWidth : 480,
  );

  useEffect(() => {
    patchZoneParams(bucket, {
      preset,
      resolution,
      crf,
      startTime,
      endTime,
      losslessTrim,
      targetFormat,
      muteAudio,
      gifFps,
      gifWidth,
    });
  }, [
    bucket,
    patchZoneParams,
    preset,
    resolution,
    crf,
    startTime,
    endTime,
    losslessTrim,
    targetFormat,
    muteAudio,
    gifFps,
    gifWidth,
  ]);

  useEffect(() => {
    setErrMsg(null);
    setTimelineOpen(false);
  }, [zone]);

  // Automatically align trim/GIF endTime to actual video duration when a video is loaded or replaced
  useEffect(() => {
    if (zone !== "video-trim" && zone !== "video-gif") return;
    const first = files[0];
    if (!first) {
      lastTimedFileIdRef.current = null;
      return;
    }
    if (lastTimedFileIdRef.current === first.file_id) return;
    lastTimedFileIdRef.current = first.file_id;
    const dur = first.meta.media?.duration || 0;
    setStartTime("00:00:00");
    if (dur > 0) {
      const defaultEnd = zone === "video-gif" ? Math.min(dur, 10) : dur;
      setEndTime(formatSecToHms(defaultEnd, dur < 10));
    } else {
      setEndTime("");
    }
  }, [zone, files]);

  const carryOverSource = useMemo(() => {
    if (files.length > 0) return null;
    for (const candidate of VIDEO_BUCKET_LABELS) {
      if (candidate.bucket === bucket) continue;
      const list = zoneFiles[candidate.bucket];
      if (list && list.length > 0) {
        return { label: candidate.label, files: list };
      }
    }
    return null;
  }, [files.length, bucket, zoneFiles]);

  const ffmpegMissing = health && !health.dependencies.ffmpeg.available;
  const isSingleVideo = zone === "video-trim" || zone === "video-gif";

  const handleStart = async () => {
    if (files.length === 0) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const fileIds = files.map((f) => f.file_id);
      let tasks;
      if (zone === "video-compress") {
        tasks = await compressVideos({
          file_ids: fileIds,
          preset,
          crf: preset === "custom" ? crf : null,
          resolution,
        });
      } else if (zone === "video-trim") {
        tasks = await trimVideo({
          file_id: files[0].file_id,
          start_time: startTime,
          end_time: endTime,
          lossless: losslessTrim,
        });
      } else if (zone === "video-convert") {
        tasks = await convertVideos({
          file_ids: fileIds,
          target_format: targetFormat,
          mute: muteAudio,
        });
      } else {
        tasks = await videoToGif({
          file_id: files[0].file_id,
          start_time: startTime,
          end_time: endTime,
          fps: gifFps,
          width: gifWidth,
        });
      }
      enqueueTasks(tasks);
      setRecentTaskIds(tasks.map((t) => t.task_id));
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "提交视频处理任务失败，请检查参数或 FFmpeg 状态");
    } finally {
      setBusy(false);
    }
  };

  const trimValidation = useMemo(
    () =>
      zone === "video-trim" || zone === "video-gif"
        ? validateTimeRange(startTime, endTime)
        : {},
    [zone, startTime, endTime],
  );
  const trimInvalid = Boolean(trimValidation.message);

  const dropCfg = {
    "video-compress": {
      label: "点击或拖入需要压缩的视频文件",
      hint: "支持微信分享/轻度/均衡/高清画质预设与 1080p/720p/480p 缩放，显著缩小体积",
      cta: `开始压缩 (${files.length})`,
    },
    "video-trim": {
      label: "点击或拖入单个视频文件进行裁剪",
      hint: "支持打开音画同步波形时间轴直观拖拽起止点，可选无损快剪或精准重编码",
      cta: "开始裁剪视频",
    },
    "video-convert": {
      label: "点击或拖入需要转换格式的视频文件",
      hint: "支持 MP4 / MOV / MKV / WebM 互转，可选一键去除音轨导出静音视频",
      cta: `转为 ${targetFormat.toUpperCase()} (${files.length})`,
    },
    "video-gif": {
      label: "点击或拖入单个视频截取高清 GIF 动图",
      hint: "采用 FFmpeg 双通道调色板算法，输出画质细腻、体积小巧的循环动图",
      cta: "生成高清 GIF",
    },
  }[zone];

  return (
    <div className="space-y-5">
      {ffmpegMissing && (
        <div
          role="status"
          aria-live="polite"
          className="animate-float-in rounded-2xl border border-amber-700/20 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-900 dark:text-amber-200"
        >
          未检测到 FFmpeg：请先安装 FFmpeg 或在右上角「偏好与引擎设置」中指定可执行文件路径。
        </div>
      )}

      <GlassStage className="p-5 sm:p-6">
        {carryOverSource && (
          <div
            className="animate-float-in mb-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-[14px] px-3.5 py-2"
            style={{
              background: "var(--zone-accent-soft)",
              border: "1px solid var(--zone-accent-border)",
            }}
          >
            <span className="text-[12px] font-medium" style={{ color: "var(--ink-primary)" }}>
              刚才在「{carryOverSource.label}」导入了 {carryOverSource.files.length} 个视频
              {isSingleVideo && carryOverSource.files.length > 1
                ? "（单视频模式将带入第 1 个）"
                : ""}
            </span>
            <button
              type="button"
              onClick={() =>
                setFiles(
                  isSingleVideo
                    ? [carryOverSource.files[0]]
                    : carryOverSource.files.slice(0, 20),
                )
              }
              className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11.5px] font-medium"
              style={{
                background: "var(--glass-elevated)",
                color: "var(--zone-accent)",
              }}
            >
              <Forward size={12} aria-hidden="true" />
              一键带入当前工具
            </button>
          </div>
        )}

        <FileDropzone
          accept=".mp4,.mkv,.mov,.avi,.webm,.flv"
          extensions={["mp4", "mkv", "mov", "avi", "webm", "flv"]}
          multiple={!isSingleVideo}
          maxFiles={isSingleVideo ? 1 : 20}
          maxFileSizeMB={1024}
          emblemKind="video"
          label={dropCfg.label}
          hint={dropCfg.hint}
          formatTags={["MP4", "MOV", "MKV", "WEBM"]}
          files={files}
          onFilesChange={setFiles}
        />

        <div
          className="mt-5 space-y-3.5 pt-4"
          style={{ borderTop: "1px solid var(--hairline)" }}
        >
          {files.length === 0 && (
            <div className="flex items-center justify-between px-0.5">
              <span
                className="text-[11.5px] font-medium"
                style={{ color: "var(--ink-muted)" }}
              >
                处理参数 · 导入视频前可预先设定
              </span>
            </div>
          )}

          <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3.5">
              {zone === "video-compress" && (
                <>
                  <MacSelect
                    label="画质预设"
                    value={preset}
                    onChange={(v) =>
                      setPreset(
                        v as "wechat" | "light" | "balanced" | "high" | "custom",
                      )
                    }
                    options={[
                      { value: "wechat", label: "微信/社交分享 (720p · 小体积)" },
                      { value: "balanced", label: "均衡压缩 (CRF 26 · 推荐)" },
                      { value: "light", label: "轻度压缩 (CRF 22 · 高清晰)" },
                      { value: "high", label: "高清保真 (CRF 19)" },
                      { value: "custom", label: "自定义 CRF" },
                    ]}
                  />
                  <MacSelect
                    label="分辨率"
                    value={resolution}
                    onChange={(v) =>
                      setResolution(v as "original" | "1080p" | "720p" | "480p")
                    }
                    options={[
                      { value: "original", label: "保持原分辨率" },
                      { value: "1080p", label: "限制至 1080p" },
                      { value: "720p", label: "限制至 720p" },
                      { value: "480p", label: "限制至 480p" },
                    ]}
                  />
                  {preset === "custom" && (
                    <label
                      className="inline-flex items-center gap-2 text-[13px]"
                      title="CRF 数值越小画质越清晰、体积越大；日常推荐 22–26"
                    >
                      <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                        CRF {crf}
                      </span>
                      <input
                        type="range"
                        name="video-crf"
                        min={16}
                        max={38}
                        value={crf}
                        onChange={(e) => setCrf(Number(e.target.value))}
                        className="w-24 accent-[var(--zone-accent)]"
                      />
                    </label>
                  )}
                  <span className="basis-full text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                    提示：CRF 数值越小画质越清晰、文件越大；日常分享推荐 22–26（数值越大体积越小）。
                  </span>
                </>
              )}

              {(zone === "video-trim" || zone === "video-gif") && (
                <>
                  <button
                    type="button"
                    disabled={files.length === 0}
                    onClick={() => setTimelineOpen(true)}
                    className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium"
                  >
                    <Scissors size={13.5} aria-hidden="true" />
                    <span>打开音画时间轴精裁</span>
                  </button>

                  <div className="inline-flex flex-nowrap items-center gap-2.5">
                    <label className="inline-flex items-center gap-1.5 text-[13px]">
                      <span className="shrink-0" style={{ color: "var(--ink-secondary)" }}>起点</span>
                      <input
                        type="text"
                        name="video-trim-start"
                        autoComplete="off"
                        spellCheck={false}
                        aria-invalid={Boolean(trimValidation.startError)}
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                        placeholder="00:00:00"
                        className="mac-input tabular-nums w-32 rounded-full px-3.5 py-1.5 text-[12.5px]"
                        style={
                          trimValidation.startError
                            ? { borderColor: "var(--status-err)" }
                            : undefined
                        }
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[13px]">
                      <span className="shrink-0" style={{ color: "var(--ink-secondary)" }}>终点</span>
                      <input
                        type="text"
                        name="video-trim-end"
                        autoComplete="off"
                        spellCheck={false}
                        aria-invalid={Boolean(trimValidation.endError)}
                        value={endTime}
                        onChange={(e) => setEndTime(e.target.value)}
                        placeholder="留空至结尾"
                        className="mac-input tabular-nums w-32 rounded-full px-3.5 py-1.5 text-[12.5px]"
                        style={
                          trimValidation.endError
                            ? { borderColor: "var(--status-err)" }
                            : undefined
                        }
                      />
                    </label>
                  </div>

                  {zone === "video-trim" && (
                    <>
                      <MacToggle
                        checked={losslessTrim}
                        onChange={setLosslessTrim}
                        label="无损极速剪辑 (关键帧 Copy)"
                      />
                      <span className="basis-full text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                        说明：关键帧 Copy 不重新编码、秒级无损输出，起止点会吸附至最近关键帧；关闭后将逐帧精准重编码。
                      </span>
                    </>
                  )}

                  {zone === "video-gif" && (
                    <>
                      <MacSelect
                        label="帧率"
                        value={gifFps}
                        onChange={(v) => setGifFps(Number(v))}
                        options={[
                          { value: 8, label: "8 fps (极小体积)" },
                          { value: 10, label: "10 fps" },
                          { value: 12, label: "12 fps (推荐)" },
                          { value: 15, label: "15 fps (流畅)" },
                          { value: 20, label: "20 fps (高帧率)" },
                        ]}
                      />
                      <MacSelect
                        label="画面宽度"
                        value={gifWidth}
                        onChange={(v) => setGifWidth(Number(v))}
                        options={[
                          { value: 320, label: "320 px (表情包)" },
                          { value: 480, label: "480 px (推荐)" },
                          { value: 640, label: "640 px (高清)" },
                          { value: 800, label: "800 px (超清)" },
                        ]}
                      />
                      <span className="basis-full text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                        说明：采用双通道调色板算法，先分析整段画面生成专属 256 色表再渲染，显著减少色带与噪点。
                      </span>
                    </>
                  )}

                  {trimValidation.message && (
                    <span
                      role="alert"
                      className="basis-full text-[11.5px] font-medium"
                      style={{ color: "var(--status-err)" }}
                    >
                      {trimValidation.message}
                    </span>
                  )}
                </>
              )}

              {zone === "video-convert" && (
                <>
                  <MacSelect
                    label="目标格式"
                    value={targetFormat}
                    onChange={(v) =>
                      setTargetFormat(v as "mp4" | "mov" | "mkv" | "webm")
                    }
                    options={[
                      { value: "mp4", label: "MP4 (全平台 H.264)" },
                      { value: "mov", label: "MOV (Apple / 剪辑友好)" },
                      { value: "mkv", label: "MKV (开源封装)" },
                      { value: "webm", label: "WebM (网页 VP9)" },
                    ]}
                  />
                  <MacToggle
                    checked={muteAudio}
                    onChange={setMuteAudio}
                    label="一键去除音轨 (静音导出)"
                  />
                </>
              )}
            </div>

            <button
              type="button"
              disabled={files.length === 0 || trimInvalid || busy}
              onClick={() => void handleStart()}
              className="btn-espresso inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full px-6 py-2.5 text-[13.5px] font-medium sm:ml-auto sm:w-auto"
            >
              <span>
                {busy
                  ? "正在提交…"
                  : files.length === 0
                    ? "导入视频后开始"
                    : trimInvalid
                      ? "请修正时间范围"
                      : dropCfg.cta}
              </span>
              {busy ? (
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              ) : (
                <ArrowRight size={15} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {errMsg && (
          <div
            role="alert"
            aria-live="polite"
            className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-2.5 text-[12.5px] text-red-700 dark:text-red-300"
          >
            {errMsg}
          </div>
        )}

        <JobStatusPanel
          taskIds={recentTaskIds}
          onReprocess={() => void handleStart()}
          onDismiss={() => setRecentTaskIds([])}
        />
      </GlassStage>

      {/* Reuse wide-screen synced Video + Waveform Timeline Modal cleanly */}
      <TrimTimelineModal
        open={timelineOpen && Boolean(files[0])}
        nodeLabel={zone === "video-gif" ? "视频转 GIF 选段" : "视频精准裁剪"}
        file={files[0] || null}
        sourceHint="音画同步精裁"
        initialStartTime={startTime}
        initialEndTime={endTime}
        onApply={(s, e) => {
          setStartTime(s);
          setEndTime(e);
        }}
        onClose={() => setTimelineOpen(false)}
      />
    </div>
  );
};
