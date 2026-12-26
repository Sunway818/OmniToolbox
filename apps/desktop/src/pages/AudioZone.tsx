import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Forward, Loader2, Scissors } from "lucide-react";
import {
  compressNormalizeAudio,
  concatAudio,
  extractAudio,
  transcodeAudio,
  trimAudio,
  UploadedFile,
} from "../api/client";
import { FileDropzone, type FilesStateUpdate } from "../components/FileDropzone";
import { JobStatusPanel } from "../components/JobStatusPanel";
import { GlassStage } from "../components/ui/GlassStage";
import { MacSelect } from "../components/ui/MacSelect";
import { MacToggle } from "../components/ui/MacToggle";
import { SegmentedControl, SegmentOption } from "../components/ui/SegmentedControl";
import { useAppStore } from "../stores/useAppStore";
import { validateTimeRange } from "../utils/validators";
import { TrimTimelineModal } from "../workflow/TrimTimelineModal";

const EMPTY_FILES: UploadedFile[] = [];
const EMPTY_TASK_IDS: string[] = [];

export type AudioZoneId =
  | "audio-extract"
  | "audio-transcode"
  | "audio-edit"
  | "audio-enhance";

type EditSubMode = "trim" | "concat";

const EDIT_SEGMENTS: SegmentOption<EditSubMode>[] = [
  { id: "trim", label: "精准裁剪" },
  { id: "concat", label: "多段拼接" },
];

const AUDIO_FORMAT_OPTIONS = [
  { value: "mp3", label: "MP3" },
  { value: "wav", label: "WAV 无损" },
  { value: "flac", label: "FLAC 无损" },
  { value: "aac", label: "AAC" },
  { value: "m4a", label: "M4A" },
  { value: "ogg", label: "OGG" },
];

interface AudioZoneProps {
  zone: AudioZoneId;
}

const AUDIO_BUCKET_LABELS: { bucket: string; label: string }[] = [
  { bucket: "audio:audio-transcode", label: "音频格式互转" },
  { bucket: "audio:audio-edit:trim", label: "音频裁剪" },
  { bucket: "audio:audio-edit:concat", label: "多段拼接" },
  { bucket: "audio:audio-enhance", label: "压缩与响度" },
];

const VIDEO_SOURCE_BUCKETS: { bucket: string; label: string }[] = [
  { bucket: "video:video-compress", label: "视频压缩瘦身" },
  { bucket: "video:video-trim", label: "视频精准裁剪" },
  { bucket: "video:video-convert", label: "视频格式互转" },
  { bucket: "video:video-gif", label: "视频转高清 GIF" },
];

export const AudioZone: React.FC<AudioZoneProps> = ({ zone }) => {
  const enqueueTasks = useAppStore((s) => s.enqueueTasks);
  const zoneFiles = useAppStore((s) => s.zoneFiles);
  const pendingAction = useAppStore((s) => s.pendingAction);
  const consumePendingAction = useAppStore((s) => s.consumePendingAction);
  const savedSubMode = useAppStore((s) => s.zoneSubAction["audio-edit"]);
  const setZoneSubAction = useAppStore((s) => s.setZoneSubAction);
  const setZoneFiles = useAppStore((s) => s.setZoneFiles);
  const setZoneRecentTaskIds = useAppStore((s) => s.setZoneRecentTaskIds);
  const patchZoneParams = useAppStore((s) => s.patchZoneParams);

  const editMode: EditSubMode =
    savedSubMode === "concat" ? "concat" : "trim";
  const bucket =
    zone === "audio-edit" ? `audio:audio-edit:${editMode}` : `audio:${zone}`;

  const files = useAppStore((s) => s.zoneFiles[bucket] ?? EMPTY_FILES);
  const recentTaskIds = useAppStore(
    (s) => s.zoneRecentTaskIds[bucket] ?? EMPTY_TASK_IDS,
  );
  const savedParams = useAppStore((s) => s.zoneParams[bucket]);

  const setFiles = useCallback(
    (next: FilesStateUpdate) => setZoneFiles(bucket, next),
    [bucket, setZoneFiles],
  );
  const setRecentTaskIds = useCallback(
    (ids: string[]) => setZoneRecentTaskIds(bucket, ids),
    [bucket, setZoneRecentTaskIds],
  );

  const [targetFormat, setTargetFormat] = useState(
    typeof savedParams?.targetFormat === "string" ? savedParams.targetFormat : "mp3",
  );
  const [bitrate, setBitrate] = useState(
    typeof savedParams?.bitrate === "string" ? savedParams.bitrate : "192k",
  );
  const [sampleRate, setSampleRate] = useState<string>(
    typeof savedParams?.sampleRate === "string" ? savedParams.sampleRate : "",
  );
  const [startTime, setStartTime] = useState(
    typeof savedParams?.startTime === "string" ? savedParams.startTime : "00:00:00",
  );
  const [endTime, setEndTime] = useState(
    typeof savedParams?.endTime === "string" ? savedParams.endTime : "",
  );
  const [normalizeLoudness, setNormalizeLoudness] = useState(
    typeof savedParams?.normalizeLoudness === "boolean"
      ? savedParams.normalizeLoudness
      : true,
  );
  const [targetLufs, setTargetLufs] = useState(
    typeof savedParams?.targetLufs === "number" ? savedParams.targetLufs : -16,
  );
  const [outputName, setOutputName] = useState(
    typeof savedParams?.outputName === "string"
      ? savedParams.outputName
      : "merged_audio",
  );
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const lastTrimFileIdRef = useRef<string | null>(files[0]?.file_id ?? null);
  const paramsBucketRef = useRef(bucket);

  // Sync local params when switching trim <-> concat without overwriting the new bucket
  useEffect(() => {
    if (paramsBucketRef.current === bucket) return;
    paramsBucketRef.current = bucket;
    const p = useAppStore.getState().zoneParams[bucket];
    setTargetFormat(typeof p?.targetFormat === "string" ? p.targetFormat : "mp3");
    setBitrate(typeof p?.bitrate === "string" ? p.bitrate : "192k");
    setSampleRate(typeof p?.sampleRate === "string" ? p.sampleRate : "");
    setStartTime(typeof p?.startTime === "string" ? p.startTime : "00:00:00");
    setEndTime(typeof p?.endTime === "string" ? p.endTime : "");
    setNormalizeLoudness(
      typeof p?.normalizeLoudness === "boolean" ? p.normalizeLoudness : true,
    );
    setTargetLufs(typeof p?.targetLufs === "number" ? p.targetLufs : -16);
    setOutputName(typeof p?.outputName === "string" ? p.outputName : "merged_audio");
  }, [bucket]);

  useEffect(() => {
    const target = consumePendingAction();
    if (zone === "audio-edit" && (target === "trim" || target === "concat")) {
      setZoneSubAction("audio-edit", target);
    }
    setErrMsg(null);
  }, [zone, pendingAction, consumePendingAction, setZoneSubAction]);

  useEffect(() => {
    if (paramsBucketRef.current !== bucket) return;
    patchZoneParams(bucket, {
      targetFormat,
      bitrate,
      sampleRate,
      startTime,
      endTime,
      normalizeLoudness,
      targetLufs,
      outputName,
    });
  }, [
    bucket,
    patchZoneParams,
    targetFormat,
    bitrate,
    sampleRate,
    startTime,
    endTime,
    normalizeLoudness,
    targetLufs,
    outputName,
  ]);

  const switchEditMode = (next: EditSubMode) => {
    setZoneSubAction("audio-edit", next);
    setErrMsg(null);
  };

  const handleStart = async () => {
    if (files.length === 0) return;
    if (zone === "audio-edit" && editMode === "concat" && files.length < 2) {
      setErrMsg("多段拼接需要至少导入 2 个音频文件");
      return;
    }
    setBusy(true);
    setErrMsg(null);
    try {
      const sr = sampleRate ? Number(sampleRate) : null;
      let tasks;
      if (zone === "audio-extract") {
        tasks = await extractAudio({
          file_ids: files.map((f) => f.file_id),
          target_format: targetFormat,
          bitrate,
          sample_rate: sr,
        });
      } else if (zone === "audio-transcode") {
        tasks = await transcodeAudio({
          file_ids: files.map((f) => f.file_id),
          target_format: targetFormat,
          bitrate,
          sample_rate: sr,
        });
      } else if (zone === "audio-edit" && editMode === "trim") {
        tasks = await trimAudio({
          file_id: files[0].file_id,
          start_time: startTime,
          end_time: endTime,
          target_format: targetFormat,
        });
      } else if (zone === "audio-edit" && editMode === "concat") {
        tasks = await concatAudio({
          file_ids: files.map((f) => f.file_id),
          target_format: targetFormat,
          bitrate,
          output_name: outputName,
        });
      } else {
        tasks = await compressNormalizeAudio({
          file_ids: files.map((f) => f.file_id),
          target_format: targetFormat,
          bitrate,
          normalize_loudness: normalizeLoudness,
          target_lufs: targetLufs,
        });
      }
      enqueueTasks(tasks);
      setRecentTaskIds(tasks.map((t) => t.task_id));
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "提交音频任务失败");
    } finally {
      setBusy(false);
    }
  };

  const isExtract = zone === "audio-extract";
  const isTrim = zone === "audio-edit" && editMode === "trim";
  const isConcat = zone === "audio-edit" && editMode === "concat";

  const carryOverSource = useMemo(() => {
    if (files.length > 0) return null;
    const pool = isExtract ? VIDEO_SOURCE_BUCKETS : AUDIO_BUCKET_LABELS;
    for (const candidate of pool) {
      if (candidate.bucket === bucket) continue;
      const list = zoneFiles[candidate.bucket];
      if (list && list.length > 0) {
        return { label: candidate.label, files: list };
      }
    }
    return null;
  }, [files.length, isExtract, bucket, zoneFiles]);

  useEffect(() => {
    if (!isTrim) return;
    const currentId = files[0]?.file_id ?? null;
    if (currentId && lastTrimFileIdRef.current && currentId !== lastTrimFileIdRef.current) {
      setStartTime("00:00:00");
      setEndTime("");
    }
    lastTrimFileIdRef.current = currentId;
  }, [files, isTrim]);

  const label = isExtract
    ? "点击或拖入视频文件"
    : zone === "audio-transcode"
      ? "点击或拖入音频文件"
      : isTrim
        ? "点击或拖入单个音频文件"
        : isConcat
          ? "点击或拖入多段音频文件"
          : "点击或拖入音频文件";

  const hint = isExtract
    ? "支持批量剥离视频音轨，点击视频可预览画面与进度"
    : isTrim
      ? "导入音频后自动展开播放器，可边听边点击「设为起点」「设为终点」标记裁剪区间"
      : isConcat
        ? "支持拖拽调整拼接顺序，自动统一采样率与声道"
        : "点击音频文件即可行内试听并自由拖拽进度条";

  const trimValidation = useMemo(
    () => (isTrim ? validateTimeRange(startTime, endTime) : {}),
    [isTrim, startTime, endTime],
  );
  const trimInvalid = Boolean(trimValidation.message);

  const ctaLabel = isExtract
    ? `提取音频 (${files.length})`
    : zone === "audio-transcode"
      ? `开始转换 (${files.length})`
      : isTrim
        ? "开始裁剪"
        : isConcat
          ? `开始拼接 (${files.length})`
          : `开始处理 (${files.length})`;

  return (
    <div className="space-y-5">
      {zone === "audio-edit" && (
        <SegmentedControl
          options={EDIT_SEGMENTS}
          value={editMode}
          onChange={switchEditMode}
        />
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
              刚才在「{carryOverSource.label}」导入了 {carryOverSource.files.length} 个
              {isExtract ? "视频" : "音频"}文件
              {isTrim && carryOverSource.files.length > 1 ? "（单文件模式将带入第 1 个）" : ""}
            </span>
            <button
              type="button"
              onClick={() =>
                setFiles(
                  isTrim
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
          accept={
            isExtract
              ? ".mp4,.mkv,.mov,.avi,.webm,.flv"
              : ".mp3,.wav,.flac,.aac,.m4a,.ogg"
          }
          extensions={
            isExtract
              ? ["mp4", "mkv", "mov", "avi", "webm", "flv"]
              : ["mp3", "wav", "flac", "aac", "m4a", "ogg"]
          }
          multiple={!isTrim}
          reorderable={isConcat}
          maxFiles={isTrim ? 1 : 20}
          maxFileSizeMB={isExtract ? 1024 : 300}
          emblemKind={isExtract ? "video" : "audio"}
          label={label}
          hint={hint}
          formatTags={
            isExtract
              ? ["MP4", "MKV", "MOV", "AVI", "WEBM"]
              : ["MP3", "WAV", "FLAC", "AAC", "M4A", "OGG"]
          }
          files={files}
          onFilesChange={setFiles}
          autoExpandAudio={isTrim}
          trimControl={
            isTrim
              ? {
                  startTime,
                  endTime,
                  onSetStart: setStartTime,
                  onSetEnd: setEndTime,
                }
              : undefined
          }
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
                处理参数 · 导入文件前可预先设定
              </span>
            </div>
          )}

          <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3.5">
              <MacSelect
                label="输出"
                value={targetFormat}
                onChange={setTargetFormat}
                options={AUDIO_FORMAT_OPTIONS}
              />

              {targetFormat !== "wav" && targetFormat !== "flac" && !isTrim && (
                <MacSelect
                  label="码率"
                  value={bitrate}
                  onChange={setBitrate}
                  options={[
                    { value: "96k", label: "96 kbps" },
                    { value: "128k", label: "128 kbps" },
                    { value: "192k", label: "192 kbps" },
                    { value: "320k", label: "320 kbps" },
                  ]}
                />
              )}

              {(isExtract || zone === "audio-transcode") && (
                <MacSelect
                  label="采样率"
                  value={sampleRate}
                  onChange={setSampleRate}
                  options={[
                    { value: "", label: "原采样率" },
                    { value: "44100", label: "44.1 kHz" },
                    { value: "48000", label: "48 kHz" },
                  ]}
                />
              )}

              {isTrim && (
                <>
                  <button
                    type="button"
                    disabled={files.length === 0}
                    onClick={() => setTimelineOpen(true)}
                    className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium"
                  >
                    <Scissors size={13.5} aria-hidden="true" />
                    <span>打开波形时间轴精裁</span>
                  </button>
                  <div className="inline-flex flex-nowrap items-center gap-2.5">
                    <label className="inline-flex items-center gap-1.5 text-[13px]">
                      <span className="shrink-0" style={{ color: "var(--ink-secondary)" }}>起点</span>
                      <input
                        type="text"
                        name="audio-trim-start"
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
                        name="audio-trim-end"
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

              {isConcat && (
                <label className="inline-flex items-center gap-2 text-[13px]">
                  <span style={{ color: "var(--ink-secondary)" }}>文件名</span>
                  <input
                    type="text"
                    name="audio-concat-output-name"
                    autoComplete="off"
                    spellCheck={false}
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    className="mac-input w-44 rounded-full px-3.5 py-1.5 text-[12.5px]"
                  />
                </label>
              )}

              {zone === "audio-enhance" && (
                <>
                  <MacToggle
                    checked={normalizeLoudness}
                    onChange={setNormalizeLoudness}
                    label="EBU R128 响度标准化"
                  />
                  {normalizeLoudness && (
                    <MacSelect
                      ariaLabel="目标响度标准"
                      value={targetLufs}
                      onChange={(v) => setTargetLufs(Number(v))}
                      options={[
                        { value: -14, label: "-14 LUFS 音乐" },
                        { value: -16, label: "-16 LUFS 播客" },
                        { value: -23, label: "-23 LUFS 广电" },
                      ]}
                    />
                  )}
                  <span className="basis-full text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                    说明：EBU R128 按人耳感知自动平衡整体音量；LUFS 绝对值越小听感越响（-16 适合播客与视频，-14 适合音乐，-23 为广播规范）。
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              disabled={files.length === 0 || (isConcat && files.length < 2) || trimInvalid || busy}
              onClick={() => void handleStart()}
              className="btn-espresso inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full px-6 py-2.5 text-[13.5px] font-medium sm:w-auto"
            >
              <span>
                {busy
                  ? "正在提交…"
                  : files.length === 0
                    ? "导入文件后开始"
                    : trimInvalid
                      ? "请修正时间范围"
                      : ctaLabel}
              </span>
              {busy ? (
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              ) : (
                <ArrowRight size={15} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {isConcat && files.length === 1 && (
          <div
            role="status"
            aria-live="polite"
            className="mt-3 text-[12px]"
            style={{ color: "var(--ink-muted)" }}
          >
            再添加至少 1 段音频即可开始拼接。
          </div>
        )}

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

      {isTrim && (
        <TrimTimelineModal
          open={timelineOpen && Boolean(files[0])}
          nodeLabel="音频精准裁剪"
          file={files[0] || null}
          sourceHint="波形时间轴精裁"
          initialStartTime={startTime}
          initialEndTime={endTime}
          onApply={(s, e) => {
            setStartTime(s);
            setEndTime(e);
          }}
          onClose={() => setTimelineOpen(false)}
        />
      )}
    </div>
  );
};
