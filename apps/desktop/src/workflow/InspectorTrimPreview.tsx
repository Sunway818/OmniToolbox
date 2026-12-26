import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Flag,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Scissors,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { getRawFileUrl, type UploadedFile } from "../api/client";
import { MacSelect } from "../components/ui/MacSelect";
import {
  formatSecToHms,
  parseTimeToSec,
} from "../components/preview/InlineAudioPlayer";
import {
  isVideoFile,
  type UpstreamMediaResolution,
} from "./upstreamMedia";

interface InspectorTrimPreviewProps {
  nodeId: string;
  resolution: UpstreamMediaResolution;
  startTime: string;
  endTime: string;
  onSetStart: (hms: string) => void;
  onSetEnd: (hms: string) => void;
  onSetRange?: (startHms: string, endHms: string) => void;
  onOpenTimelineModal: (file: UploadedFile) => void;
  onRunUpstream: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
  isWorkflowRunning: boolean;
}

const RATES = [1, 1.25, 1.5, 2, 0.75];

function fmtCompact(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const tenth = Math.floor((sec - Math.floor(sec)) * 10);
  return `${m}:${String(s).padStart(2, "0")}.${tenth}`;
}

/**
 * Compact side-inspector upstream media player & trim marker controller
 * tailored for the 268px Xcode inspector column. Supports both Audio and
 * Video upstream sources, slice auditioning, and one-click expansion into
 * the wide-screen Precision Trim Studio modal.
 */
export const InspectorTrimPreview: React.FC<InspectorTrimPreviewProps> = ({
  nodeId,
  resolution,
  startTime,
  endTime,
  onSetStart,
  onSetEnd,
  onSetRange,
  onOpenTimelineModal,
  onRunUpstream,
  onSelectNode,
  isWorkflowRunning,
}) => {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const [playing, setPlaying] = useState(false);
  const [auditioning, setAuditioning] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [rateIdx, setRateIdx] = useState(0);
  const [dragging, setDragging] = useState(false);

  const files = resolution.files;
  const safeIdx = selectedIdx < files.length ? selectedIdx : 0;
  const activeFile: UploadedFile | undefined = files[safeIdx];
  const src = activeFile ? getRawFileUrl(activeFile.file_id) : "";
  const isVideo = activeFile ? isVideoFile(activeFile) : false;

  useEffect(() => {
    setPlaying(false);
    setAuditioning(false);
    setCurrentTime(0);
    setDuration(activeFile?.meta?.media?.duration || 0);
    return () => {
      const el = mediaRef.current;
      if (el) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
    };
  }, [activeFile?.file_id, activeFile?.meta?.media?.duration, nodeId]);

  // Empty state: no playable files uploaded anywhere upstream
  if (resolution.mode === "none" || !activeFile) {
    return (
      <div
        className="space-y-2 rounded-[6px] p-2.5"
        style={{
          background: "var(--mac-control-bg)",
          border: "1px solid var(--mac-divider)",
        }}
      >
        <div
          className="text-[11px] leading-relaxed"
          style={{ color: "var(--mac-ink-2)" }}
        >
          上游尚未导入可试听的音频或视频文件。上传素材后即可在此播放并一键打点设定起止时间。
        </div>
        {resolution.missingInputNodeId && (
          <button
            type="button"
            onClick={() => onSelectNode(resolution.missingInputNodeId!)}
            className="mac-push-btn inline-flex h-[24px] w-full cursor-pointer items-center justify-center gap-1 px-2 text-[11px] font-medium"
          >
            <span>
              前往「{resolution.missingInputNodeLabel || "文件导入"}」上传
            </span>
            <ArrowRight size={11} strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  }

  const startSec = Math.max(0, parseTimeToSec(startTime) ?? 0);
  const rawEndSec = parseTimeToSec(endTime);
  const endSec =
    rawEndSec !== null && duration > 0
      ? Math.min(duration, rawEndSec)
      : rawEndSec ?? duration;
  const hasValidRange = duration > 0 && endSec > startSec;
  const trimLeftPct = hasValidRange ? (startSec / duration) * 100 : 0;
  const trimWidthPct = hasValidRange
    ? Math.max(1, ((endSec - startSec) / duration) * 100)
    : 0;
  const progressPct =
    duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const sliceLen = hasValidRange
    ? Math.max(0, Math.round((endSec - startSec) * 10) / 10)
    : 0;
  const startExceedsDuration = duration > 0 && startSec >= duration;
  const endExceedsDuration =
    duration > 0 && rawEndSec !== null && rawEndSec > duration + 0.25;

  const handleFitToDuration = () => {
    if (duration <= 0) return;
    const nextStart = startExceedsDuration ? "00:00:00" : startTime || "00:00:00";
    const nextEnd = formatSecToHms(duration, duration < 10);
    if (onSetRange) {
      onSetRange(nextStart, nextEnd);
    } else {
      if (startExceedsDuration) onSetStart(nextStart);
      onSetEnd(nextEnd);
    }
  };

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    setAuditioning(false);
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const handleAudition = () => {
    const el = mediaRef.current;
    if (!el || !hasValidRange) return;
    if (auditioning && !el.paused) {
      el.pause();
      setAuditioning(false);
      return;
    }
    el.currentTime = startSec;
    setCurrentTime(startSec);
    setAuditioning(true);
    void el.play().catch(() => {});
  };

  const handleMarkStart = () => {
    const t = mediaRef.current?.currentTime ?? currentTime;
    if (duration > 0 && t >= duration) return;
    onSetStart(formatSecToHms(t, true));
    if (rawEndSec !== null && t >= rawEndSec) {
      const fallbackEnd = duration > 0 ? Math.min(duration, t + 2) : t + 2;
      onSetEnd(formatSecToHms(fallbackEnd, true));
    }
  };

  const handleMarkEnd = () => {
    const t = mediaRef.current?.currentTime ?? currentTime;
    if (t <= 0) return;
    onSetEnd(formatSecToHms(t, true));
    if (t <= startSec) {
      onSetStart(formatSecToHms(Math.max(0, t - 2), true));
    }
  };

  const seekByClientX = (clientX: number) => {
    const track = trackRef.current;
    const el = mediaRef.current;
    if (!track || !el || duration <= 0) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const next = ratio * duration;
    el.currentTime = next;
    setCurrentTime(next);
  };

  const toggleMute = () => {
    const el = mediaRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  };

  const cycleRate = () => {
    const next = (rateIdx + 1) % RATES.length;
    setRateIdx(next);
    if (mediaRef.current) {
      mediaRef.current.playbackRate = RATES[next];
    }
  };

  const onLoadedMetadata = (e: React.SyntheticEvent<HTMLMediaElement>) => {
    const d = e.currentTarget.duration;
    if (Number.isFinite(d) && d > 0) setDuration(d);
  };

  const onTimeUpdate = (e: React.SyntheticEvent<HTMLMediaElement>) => {
    const now = e.currentTarget.currentTime;
    if (!dragging) setCurrentTime(now);
    if (auditioning && hasValidRange && now >= endSec) {
      e.currentTarget.pause();
      e.currentTarget.currentTime = endSec;
      setCurrentTime(endSec);
      setAuditioning(false);
    }
  };

  return (
    <div
      className="space-y-2 rounded-[6px] p-2.5"
      style={{
        background: "var(--mac-control-bg)",
        border: "1px solid var(--mac-divider)",
      }}
    >
      {/* Top Bar: Source indicator + Expand Precision Modal Button */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="min-w-0">
          <div
            className="truncate text-[11px] font-medium"
            style={{ color: "var(--mac-ink-1)" }}
            title={activeFile.name}
          >
            {activeFile.name}
          </div>
          <div
            className="truncate text-[11px]"
            style={{ color: "var(--mac-ink-3)" }}
          >
            {resolution.mode === "direct"
              ? `直接上游 · ${resolution.sourceNodeLabel}`
              : resolution.mode === "ancestor-same-timeline"
                ? `回溯原片音轨 · ${resolution.sourceNodeLabel}`
                : `参考源 · ${resolution.sourceNodeLabel}`}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            mediaRef.current?.pause();
            onOpenTimelineModal(activeFile);
          }}
          className="mac-push-btn inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-1 px-2 text-[11px] font-medium"
          style={{ color: "var(--mac-blue)" }}
          title="打开宽屏波形/视频双滑块精准裁剪面板"
        >
          <Maximize2 size={10.5} strokeWidth={1.8} aria-hidden="true" />
          <span>展开精裁</span>
        </button>
      </div>

      {/* Duration mismatch notice + 1-click fit */}
      {(startExceedsDuration || endExceedsDuration) && (
        <div
          role="alert"
          aria-live="polite"
          className="space-y-1.5 rounded-[5px] p-2 text-[11px]"
          style={{
            background: startExceedsDuration
              ? "var(--mac-red-soft)"
              : "var(--mac-orange-soft)",
            border: startExceedsDuration
              ? "1px solid rgba(180, 83, 60, 0.28)"
              : "1px solid var(--mac-orange-border)",
            color: "var(--mac-ink-1)",
          }}
        >
          <div className="flex items-start gap-1.5 leading-snug">
            <AlertTriangle
              size={12}
              aria-hidden="true"
              className="mt-0.5 shrink-0"
              style={{
                color: startExceedsDuration
                  ? "var(--mac-red)"
                  : "var(--mac-orange)",
              }}
            />
            <span className="tabular-nums">
              {startExceedsDuration
                ? `裁剪起点超出了原片总时长 (${formatSecToHms(duration, duration < 10)})，运行时会报错。`
                : `裁剪终点超出了原片总时长 (${formatSecToHms(duration, duration < 10)})。`}
            </span>
          </div>
          <button
            type="button"
            onClick={handleFitToDuration}
            className="mac-push-btn inline-flex h-[23px] w-full cursor-pointer items-center justify-center gap-1 px-2 text-[11px] font-medium"
            style={{ color: "var(--mac-blue)" }}
          >
            <Scissors size={11} strokeWidth={1.8} aria-hidden="true" />
            <span className="tabular-nums">一键适配原片时长 ({formatSecToHms(duration, duration < 10)})</span>
          </button>
        </div>
      )}

      {/* Warning Banner for Timeline-Altering Unexecuted Upstream (Plan C) */}
      {resolution.mode === "ancestor-altered" && (
        <div
          role="alert"
          aria-live="polite"
          className="space-y-1.5 rounded-[5px] p-2 text-[11px]"
          style={{
            background: "rgba(255, 149, 0, 0.09)",
            border: "1px solid rgba(255, 149, 0, 0.28)",
            color: "var(--mac-ink-1)",
          }}
        >
          <div className="flex items-start gap-1.5 leading-snug">
            <AlertTriangle
              size={12}
              aria-hidden="true"
              className="mt-0.5 shrink-0"
              style={{ color: "var(--mac-orange)" }}
            />
            <span>
              上游「{resolution.alteringNodeLabel}
              」会改变总时长，建议先运行上游获取准确时间轴。
            </span>
          </div>
          {resolution.canRunUpstream && (
            <button
              type="button"
              disabled={isWorkflowRunning}
              onClick={() => onRunUpstream(nodeId)}
              className="mac-push-btn inline-flex h-[23px] w-full cursor-pointer items-center justify-center gap-1 px-2 text-[11px] font-medium"
            >
              {isWorkflowRunning ? (
                <Loader2 size={11} className="animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles size={11} strokeWidth={1.7} aria-hidden="true" />
              )}
              <span>{isWorkflowRunning ? "正在执行上游…" : "先执行上游获取准确音频"}</span>
            </button>
          )}
        </div>
      )}

      {/* File switcher if multiple upstream tracks */}
      {files.length > 1 && (
        <MacSelect
          variant="field"
          ariaLabel="选择音视频轨道"
          value={safeIdx}
          onChange={(v) => setSelectedIdx(Number(v))}
          options={files.map((f, i) => ({
            value: i,
            label: `${i + 1}. ${f.name}`,
          }))}
        />
      )}

      {/* Synchronized Media Element: Video frame preview or hidden Audio */}
      {isVideo ? (
        <div
          className="group relative overflow-hidden rounded-[5px] bg-black"
          style={{ border: "1px solid var(--mac-divider)" }}
        >
          <video
            ref={(el) => {
              mediaRef.current = el;
            }}
            src={src}
            preload="metadata"
            playsInline
            onClick={togglePlay}
            onLoadedMetadata={onLoadedMetadata}
            onTimeUpdate={onTimeUpdate}
            onPlay={() => setPlaying(true)}
            onPause={() => {
              setPlaying(false);
              setAuditioning(false);
            }}
            onEnded={() => {
              setPlaying(false);
              setAuditioning(false);
            }}
            className="max-h-[126px] w-full cursor-pointer object-contain"
          />
          {!playing && (
            <button
              type="button"
              onClick={togglePlay}
              className="absolute inset-0 flex cursor-pointer items-center justify-center bg-black/20 transition-colors hover:bg-black/30"
              title="点击播放音画预览"
              aria-label="播放音画预览"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm">
                <Play size={13} fill="currentColor" strokeWidth={0} aria-hidden="true" className="translate-x-[1px]" />
              </span>
            </button>
          )}
        </div>
      ) : (
        <audio
          ref={(el) => {
            mediaRef.current = el;
          }}
          src={src}
          preload="metadata"
          onLoadedMetadata={onLoadedMetadata}
          onTimeUpdate={onTimeUpdate}
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false);
            setAuditioning(false);
          }}
          onEnded={() => {
            setPlaying(false);
            setAuditioning(false);
          }}
        />
      )}

      {/* Compact Scrubbing Bar with Trim Highlight */}
      <div className="space-y-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={togglePlay}
            className="mac-primary-btn flex h-[24px] w-[24px] shrink-0 cursor-pointer items-center justify-center !rounded-full"
            title={playing ? "暂停" : "播放"}
            aria-label={playing ? "暂停播放" : "播放预览"}
          >
            {playing ? (
              <Pause size={10.5} fill="currentColor" strokeWidth={0} aria-hidden="true" />
            ) : (
              <Play
                size={10.5}
                fill="currentColor"
                strokeWidth={0}
                aria-hidden="true"
                className="translate-x-[0.5px]"
              />
            )}
          </button>

          {/* Track */}
          <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label="预览播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            aria-valuetext={`${fmtCompact(currentTime)} / ${fmtCompact(duration)}`}
            onKeyDown={(e) => {
              const el = mediaRef.current;
              if (!el || duration <= 0) return;
              let next: number | null = null;
              if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
                next = Math.max(0, currentTime - 2);
              } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
                next = Math.min(duration, currentTime + 2);
              } else if (e.key === "Home") {
                next = 0;
              } else if (e.key === "End") {
                next = duration;
              }
              if (next !== null) {
                e.preventDefault();
                setAuditioning(false);
                el.currentTime = next;
                setCurrentTime(next);
              }
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(true);
              setAuditioning(false);
              seekByClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (dragging) seekByClientX(e.clientX);
            }}
            onPointerUp={(e) => {
              if (dragging) {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
                setDragging(false);
              }
            }}
            onPointerCancel={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
              setDragging(false);
            }}
            className="relative flex h-6 flex-1 cursor-pointer items-center rounded-full select-none touch-none"
          >
            <div
              className="relative h-[5px] w-full overflow-hidden rounded-full"
              style={{ background: "var(--mac-divider)" }}
            >
              {hasValidRange && (
                <div
                  className="pointer-events-none absolute top-0 bottom-0"
                  style={{
                    left: `${trimLeftPct}%`,
                    width: `${trimWidthPct}%`,
                    background: "var(--mac-blue)",
                    opacity: 0.3,
                  }}
                />
              )}
              <div
                className="h-full rounded-full"
                style={{
                  width: `${progressPct}%`,
                  background: "var(--mac-blue)",
                }}
              />
            </div>

            {hasValidRange && (
              <>
                <span
                  className="pointer-events-none absolute top-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{
                    left: `${trimLeftPct}%`,
                    background: "var(--mac-blue)",
                  }}
                />
                <span
                  className="pointer-events-none absolute top-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{
                    left: `${Math.min(100, trimLeftPct + trimWidthPct)}%`,
                    background: "var(--mac-blue)",
                  }}
                />
              </>
            )}

            <span
              className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-sm"
              style={{
                left: `${progressPct}%`,
                background: "var(--mac-ink-1)",
                border: "1.5px solid var(--mac-surface)",
              }}
            />
          </div>

          <button
            type="button"
            onClick={cycleRate}
            className="mac-tb-btn tabular-nums h-[24px] cursor-pointer px-1.5 text-[11px]"
            title="播放倍速"
            aria-label={`播放倍速，当前 ${RATES[rateIdx]} 倍`}
          >
            {RATES[rateIdx]}×
          </button>
          <button
            type="button"
            onClick={toggleMute}
            className="mac-tb-btn flex h-[20px] w-[20px] cursor-pointer items-center justify-center"
            title={muted ? "取消静音" : "静音"}
            aria-label={muted ? "取消静音" : "静音"}
          >
            {muted ? (
              <VolumeX size={11.5} aria-hidden="true" />
            ) : (
              <Volume2 size={11.5} aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Time & Slice Readout */}
        <div
          className="tabular-nums flex items-center justify-between text-[11px]"
          style={{ color: "var(--mac-ink-3)" }}
        >
          <span>
            {fmtCompact(currentTime)} / {fmtCompact(duration)}
          </span>
          {hasValidRange && (
            <span style={{ color: "var(--mac-blue)", fontWeight: 500 }}>
              选区 {sliceLen}s
            </span>
          )}
        </div>
      </div>

      {/* Quick In / Out / Audition Row */}
      <div className="grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={handleMarkStart}
          className="mac-push-btn inline-flex h-[24px] cursor-pointer items-center justify-center gap-1 px-1 text-[11px]"
          title="将当前播放位置设为裁剪起点"
        >
          <Flag size={10} aria-hidden="true" style={{ color: "var(--mac-blue)" }} />
          <span>设起点</span>
        </button>
        <button
          type="button"
          onClick={handleMarkEnd}
          className="mac-push-btn inline-flex h-[24px] cursor-pointer items-center justify-center gap-1 px-1 text-[11px]"
          title="将当前播放位置设为裁剪终点"
        >
          <Scissors size={10} aria-hidden="true" style={{ color: "var(--mac-blue)" }} />
          <span>设终点</span>
        </button>
        <button
          type="button"
          disabled={!hasValidRange}
          onClick={handleAudition}
          className="mac-push-btn inline-flex h-[24px] cursor-pointer items-center justify-center gap-1 px-1 text-[11px]"
          style={
            auditioning
              ? { color: "var(--mac-blue)", borderColor: "var(--mac-blue)" }
              : undefined
          }
          title="仅试听当前起点到终点的裁剪片段"
        >
          {auditioning ? (
            <Pause size={10} fill="currentColor" strokeWidth={0} aria-hidden="true" />
          ) : (
            <Play size={10} fill="currentColor" strokeWidth={0} aria-hidden="true" />
          )}
          <span>{auditioning ? "停止" : "试听段"}</span>
        </button>
      </div>

      {/* Optional Upstream Extract Action for Same-Timeline Ancestors */}
      {resolution.mode === "ancestor-same-timeline" &&
        resolution.canRunUpstream && (
          <button
            type="button"
            disabled={isWorkflowRunning}
            onClick={() => onRunUpstream(nodeId)}
            className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-[5px] py-1 text-[11px] transition-colors hover:bg-[var(--mac-hover)] disabled:opacity-45"
            style={{ color: "var(--mac-ink-3)" }}
            title="预先执行上游节点（如视频提音），将预览切换为提取后的真实音频文件"
          >
            {isWorkflowRunning ? (
              <Loader2 size={10.5} className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles size={10.5} strokeWidth={1.7} aria-hidden="true" />
            )}
            <span>
              {isWorkflowRunning ? "正在执行上游…" : "先执行上游生成独立音频"}
            </span>
          </button>
        )}
    </div>
  );
};
