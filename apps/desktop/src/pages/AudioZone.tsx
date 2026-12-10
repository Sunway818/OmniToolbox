import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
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

export const AudioZone: React.FC<AudioZoneProps> = ({ zone }) => {
  const enqueueTasks = useAppStore((s) => s.enqueueTasks);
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

  const ctaLabel = isExtract
    ? `提取音频 (${files.length})`
    : zone === "audio-transcode"
      ? `开始转换 (${files.length})`
      : isTrim
        ? "开始裁剪"
        : isConcat
          ? `开始拼接 (${files.length})`
          : `开始处理 (${files.length})`;

  const morphKey = zone === "audio-edit" ? `${zone}-${editMode}` : zone;

  return (
    <div className="space-y-5">
      {zone === "audio-edit" && (
        <SegmentedControl
          options={EDIT_SEGMENTS}
          value={editMode}
          onChange={switchEditMode}
        />
      )}

      <GlassStage className="p-5 sm:p-8">
        <div key={morphKey} className="animate-stage-morph">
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
            emblemKind="audio"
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
        </div>

        {files.length > 0 && (
          <div
            className="animate-float-in mt-6 flex flex-col gap-4 pt-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <div className="flex flex-wrap items-center gap-3.5">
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
                  <label className="inline-flex items-center gap-2 text-[13px]">
                    <span style={{ color: "var(--ink-secondary)" }}>起点</span>
                    <input
                      type="text"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="mac-input tabular-nums w-30 rounded-full px-3.5 py-1.5 text-[12.5px]"
                    />
                  </label>
                  <label className="inline-flex items-center gap-2 text-[13px]">
                    <span style={{ color: "var(--ink-secondary)" }}>终点</span>
                    <input
                      type="text"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      placeholder="至结尾"
                      className="mac-input tabular-nums w-30 rounded-full px-3.5 py-1.5 text-[12.5px]"
                    />
                  </label>
                </>
              )}

              {isConcat && (
                <label className="inline-flex items-center gap-2 text-[13px]">
                  <span style={{ color: "var(--ink-secondary)" }}>文件名</span>
                  <input
                    type="text"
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
                      value={targetLufs}
                      onChange={(v) => setTargetLufs(Number(v))}
                      options={[
                        { value: -14, label: "-14 LUFS 音乐" },
                        { value: -16, label: "-16 LUFS 播客" },
                        { value: -23, label: "-23 LUFS 广电" },
                      ]}
                    />
                  )}
                </>
              )}
            </div>

            <button
              type="button"
              disabled={(isConcat && files.length < 2) || busy}
              onClick={() => void handleStart()}
              className="btn-espresso inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full px-6 py-2.5 text-[13.5px] font-medium sm:w-auto"
            >
              <span>{busy ? "正在提交..." : ctaLabel}</span>
              <ArrowRight size={15} />
            </button>
          </div>
        )}

        {isConcat && files.length === 1 && (
          <div className="mt-3 text-[12px]" style={{ color: "var(--ink-muted)" }}>
            再添加至少 1 段音频即可开始拼接。
          </div>
        )}

        {errMsg && (
          <div className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-2.5 text-[12.5px] text-red-700 dark:text-red-300">
            {errMsg}
          </div>
        )}

        <JobStatusPanel
          taskIds={recentTaskIds}
          onReprocess={() => void handleStart()}
          onDismiss={() => setRecentTaskIds([])}
        />
      </GlassStage>
    </div>
  );
};
