import React, { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import {
  compressNormalizeAudio,
  concatAudio,
  extractAudio,
  transcodeAudio,
  trimAudio,
  UploadedFile,
} from "../api/client";
import { FileDropzone } from "../components/FileDropzone";
import { GlassStage } from "../components/ui/GlassStage";
import { MacSelect } from "../components/ui/MacSelect";
import { MacToggle } from "../components/ui/MacToggle";
import { SegmentedControl, SegmentOption } from "../components/ui/SegmentedControl";
import { useAppStore } from "../stores/useAppStore";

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
  const { enqueueTasks } = useAppStore();
  const [editMode, setEditMode] = useState<EditSubMode>("trim");
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [targetFormat, setTargetFormat] = useState("mp3");
  const [bitrate, setBitrate] = useState("192k");
  const [sampleRate, setSampleRate] = useState<string>("");
  const [startTime, setStartTime] = useState("00:00:00");
  const [endTime, setEndTime] = useState("00:00:30");
  const [normalizeLoudness, setNormalizeLoudness] = useState(true);
  const [targetLufs, setTargetLufs] = useState(-16);
  const [outputName, setOutputName] = useState("merged_audio");
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    setFiles([]);
    setErrMsg(null);
  }, [zone]);

  const switchEditMode = (next: EditSubMode) => {
    setEditMode(next);
    setFiles([]);
    setErrMsg(null);
  };

  const handleStart = async () => {
    if (files.length === 0) return;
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
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "提交音频任务失败");
    } finally {
      setBusy(false);
    }
  };

  const isExtract = zone === "audio-extract";
  const isTrim = zone === "audio-edit" && editMode === "trim";
  const isConcat = zone === "audio-edit" && editMode === "concat";

  const label = isExtract
    ? "拖入视频文件，快速提取纯净音轨"
    : zone === "audio-transcode"
      ? "拖入音频文件，自由转换无损或通用格式"
      : isTrim
        ? "拖入单个音频文件，按起止时间精准裁剪"
        : isConcat
          ? "拖入多段音频文件，自动对齐采样率无缝拼接"
          : "拖入音频文件，进行体积瘦身与响度统一";

  const hint = isExtract
    ? "支持批量剥离 MP4 / MKV / MOV 音轨，导出 MP3、无损 FLAC 或 WAV"
    : isConcat
      ? "不同编码与采样率的音频将自动归一化后平滑衔接"
      : "基于本地 FFmpeg 高速音频引擎，实时追踪每一秒处理进度";

  const morphKey = zone === "audio-edit" ? `${zone}-${editMode}` : zone;

  return (
    <div className="space-y-6">
      {zone === "audio-edit" && (
        <SegmentedControl
          options={EDIT_SEGMENTS}
          value={editMode}
          onChange={switchEditMode}
        />
      )}

      <GlassStage className="p-7 sm:p-9">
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
            label={label}
            hint={hint}
            formatTags={
              isExtract
                ? ["MP4", "MKV", "MOV", "AVI", "WEBM"]
                : ["MP3", "WAV", "FLAC", "AAC", "M4A", "OGG"]
            }
            files={files}
            onFilesChange={setFiles}
          />
        </div>

        {files.length > 0 && (
          <div
            className="animate-float-in mt-7 flex flex-wrap items-center justify-between gap-4 pt-6"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <div className="flex flex-wrap items-center gap-4">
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
                      className="mac-input tabular-nums w-26 rounded-full px-3.5 py-1.5 text-[12.5px]"
                    />
                  </label>
                  <label className="inline-flex items-center gap-2 text-[13px]">
                    <span style={{ color: "var(--ink-secondary)" }}>终点</span>
                    <input
                      type="text"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      placeholder="至结尾"
                      className="mac-input tabular-nums w-26 rounded-full px-3.5 py-1.5 text-[12.5px]"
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
              className="btn-espresso inline-flex cursor-pointer items-center gap-2 rounded-full px-7 py-2.5 text-[13.5px] font-medium"
            >
              <span>{busy ? "正在提交..." : `开始处理 (${files.length})`}</span>
              <ArrowRight size={15} />
            </button>
          </div>
        )}

        {errMsg && (
          <div className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-2.5 text-[12.5px] text-red-700 dark:text-red-300">
            {errMsg}
          </div>
        )}
      </GlassStage>
    </div>
  );
};
