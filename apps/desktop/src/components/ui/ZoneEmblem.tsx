import React from "react";

export type EmblemKind = "pdf" | "word" | "ppt" | "images" | "audio" | "video";

interface ZoneEmblemProps {
  kind: EmblemKind;
  dragging?: boolean;
}

/**
 * Bespoke architectural tactile centerpiece for each studio zone.
 * Reacts smoothly to parent `.group:hover` and active `dragging` states.
 */
export const ZoneEmblem: React.FC<ZoneEmblemProps> = ({ kind, dragging = false }) => {
  if (kind === "pdf") {
    // Three ivory editorial sheets: fan out on hover, pull tightly together when dragging files!
    return (
      <div aria-hidden="true" className="relative flex h-[86px] w-[112px] items-center justify-center">
        {/* Soft mineral ambient aura */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 rounded-full blur-xl transition-opacity duration-280 group-hover:opacity-90"
          style={{
            background: "var(--zone-accent-soft)",
            opacity: dragging ? 1 : 0.55,
          }}
        />

        {/* Back Left Sheet */}
        <div
          className="absolute h-[66px] w-[50px] rounded-[10px] transition-transform duration-280 group-hover:-translate-x-5 group-hover:-translate-y-1 group-hover:-rotate-[13deg]"
          style={{
            background: "var(--emblem-paper-back)",
            border: "1px solid var(--hairline-strong)",
            boxShadow: "0 8px 18px -8px rgba(42, 32, 22, 0.18)",
            transform: dragging
              ? "translateX(-2px) rotate(-2deg) scale(0.96)"
              : "translateX(-11px) rotate(-7deg)",
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        />

        {/* Back Right Sheet */}
        <div
          className="absolute h-[66px] w-[50px] rounded-[10px] transition-transform duration-280 group-hover:translate-x-5 group-hover:-translate-y-1 group-hover:rotate-[13deg]"
          style={{
            background: "var(--emblem-paper-back)",
            border: "1px solid var(--hairline-strong)",
            boxShadow: "0 8px 18px -8px rgba(42, 32, 22, 0.18)",
            transform: dragging
              ? "translateX(2px) rotate(2deg) scale(0.96)"
              : "translateX(11px) rotate(7deg)",
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        />

        {/* Center Hero Sheet */}
        <div
          className="relative z-10 flex h-[72px] w-[56px] flex-col justify-between rounded-[11px] p-2.5 transition-transform duration-280 group-hover:-translate-y-2 group-hover:scale-[1.04]"
          style={{
            background: "var(--emblem-paper)",
            border: "1px solid var(--glass-border)",
            boxShadow:
              "0 14px 28px -10px rgba(42, 32, 22, 0.22), 0 2px 6px rgba(42, 32, 22, 0.06), inset 0 1px 0 rgba(255,255,255,0.85)",
            transform: dragging ? "scale(1.06) translateY(-3px)" : undefined,
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        >
          <div className="flex items-center justify-between">
            <span
              className="h-[7px] w-[20px] rounded-full"
              style={{ background: "var(--zone-accent)" }}
            />
            <span
              className="h-[6px] w-[6px] rounded-full opacity-45"
              style={{ background: "var(--zone-accent)" }}
            />
          </div>
          <div className="space-y-1.5">
            <div className="h-[2.5px] w-full rounded-full" style={{ background: "var(--emblem-line)" }} />
            <div className="h-[2.5px] w-[82%] rounded-full" style={{ background: "var(--emblem-line)" }} />
            <div className="h-[2.5px] w-[64%] rounded-full" style={{ background: "var(--emblem-line)" }} />
          </div>
          <div
            className="tabular-nums text-right text-[8.5px] font-bold tracking-[0.12em]"
            style={{ color: "var(--zone-accent)" }}
          >
            PDF
          </div>
        </div>
      </div>
    );
  }

  if (kind === "word") {
    // Editorial manuscript card with Prussian Ink header block & floating typography lines
    return (
      <div aria-hidden="true" className="relative flex h-[86px] w-[112px] items-center justify-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 rounded-full blur-xl transition-opacity duration-280 group-hover:opacity-90"
          style={{ background: "var(--zone-accent-soft)", opacity: dragging ? 1 : 0.55 }}
        />

        {/* Underlying draft sheet */}
        <div
          className="absolute h-[68px] w-[54px] rounded-[11px] transition-transform duration-280 group-hover:translate-x-3.5 group-hover:translate-y-1 group-hover:rotate-[8deg]"
          style={{
            background: "var(--emblem-paper-back)",
            border: "1px solid var(--hairline-strong)",
            transform: dragging ? "rotate(0deg)" : "translateX(8px) translateY(3px) rotate(5deg)",
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        />

        {/* Main manuscript page */}
        <div
          className="relative z-10 flex h-[74px] w-[58px] flex-col justify-between rounded-[11px] p-2.5 transition-transform duration-280 group-hover:-translate-x-1 group-hover:-translate-y-2 group-hover:-rotate-[2deg]"
          style={{
            background: "var(--emblem-paper)",
            border: "1px solid var(--glass-border)",
            boxShadow:
              "0 14px 28px -10px rgba(42, 32, 22, 0.22), inset 0 1px 0 rgba(255,255,255,0.85)",
            transform: dragging ? "scale(1.06) translateY(-3px)" : undefined,
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        >
          <div className="flex items-center gap-1.5">
            <span
              className="flex h-4 w-4 items-center justify-center rounded-[5px] text-[9px] font-bold text-white"
              style={{ background: "var(--zone-accent)" }}
            >
              W
            </span>
            <div className="flex-1 space-y-1">
              <div className="h-[2.5px] w-full rounded-full" style={{ background: "var(--emblem-line)" }} />
              <div className="h-[2px] w-2/3 rounded-full" style={{ background: "var(--emblem-line)" }} />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="h-[2.5px] w-full rounded-full" style={{ background: "var(--emblem-line)" }} />
            <div className="h-[2.5px] w-[92%] rounded-full" style={{ background: "var(--emblem-line)" }} />
            <div className="h-[2.5px] w-[76%] rounded-full" style={{ background: "var(--emblem-line)" }} />
            <div className="h-[2.5px] w-[55%] rounded-full" style={{ background: "var(--zone-accent)", opacity: 0.55 }} />
          </div>
        </div>
      </div>
    );
  }

  if (kind === "ppt") {
    // Dual 16:9 presentation slides with opposite parallax on hover + Warm Ochre architectural chart
    return (
      <div aria-hidden="true" className="relative flex h-[86px] w-[124px] items-center justify-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 rounded-full blur-xl transition-opacity duration-280 group-hover:opacity-90"
          style={{ background: "var(--zone-accent-soft)", opacity: dragging ? 1 : 0.55 }}
        />

        {/* Back 16:9 Slide */}
        <div
          className="absolute h-[52px] w-[82px] rounded-[10px] transition-transform duration-280 group-hover:-translate-x-3.5 group-hover:-translate-y-2.5 group-hover:-rotate-[6deg]"
          style={{
            background: "var(--emblem-paper-back)",
            border: "1px solid var(--hairline-strong)",
            boxShadow: "0 8px 18px -8px rgba(42, 32, 22, 0.16)",
            transform: dragging ? "translate(0, 0) rotate(0deg)" : "translate(-7px, -6px) rotate(-3.5deg)",
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        />

        {/* Front 16:9 Hero Slide */}
        <div
          className="relative z-10 flex h-[56px] w-[88px] items-end justify-between gap-2.5 rounded-[11px] p-2.5 transition-transform duration-280 group-hover:translate-x-2 group-hover:translate-y-1 group-hover:rotate-[2deg]"
          style={{
            background: "var(--emblem-paper)",
            border: "1px solid var(--glass-border)",
            boxShadow:
              "0 14px 28px -10px rgba(42, 32, 22, 0.22), inset 0 1px 0 rgba(255,255,255,0.85)",
            transform: dragging ? "scale(1.06)" : "translate(5px, 4px)",
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        >
          <div className="flex h-full flex-1 flex-col justify-between">
            <div className="h-[5px] w-9 rounded-full" style={{ background: "var(--zone-accent)" }} />
            <div className="space-y-1.5">
              <div className="h-[2.5px] w-full rounded-full" style={{ background: "var(--emblem-line)" }} />
              <div className="h-[2.5px] w-3/4 rounded-full" style={{ background: "var(--emblem-line)" }} />
            </div>
          </div>

          {/* Minimal Ochre geometric bars (GPU scaleY from bottom, zero height reflow) */}
          <div className="flex h-8 items-end gap-1">
            <span
              className="h-5 w-[5px] origin-bottom scale-y-[0.7] rounded-full transition-transform duration-240 group-hover:scale-y-100"
              style={{ background: "var(--zone-accent)", opacity: 0.45, transitionTimingFunction: "var(--ease-out)" }}
            />
            <span
              className="h-7 w-[5px] origin-bottom scale-y-[0.84] rounded-full transition-transform duration-240 group-hover:scale-y-100"
              style={{ background: "var(--zone-accent)", opacity: 0.72, transitionTimingFunction: "var(--ease-out)" }}
            />
            <span
              className="h-8 w-[5px] origin-bottom scale-y-[0.58] rounded-full transition-transform duration-240 group-hover:scale-y-100"
              style={{ background: "var(--zone-accent)", transitionTimingFunction: "var(--ease-out)" }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (kind === "images") {
    // Fine-art twin photo print frames fanning softly on hover
    return (
      <div aria-hidden="true" className="relative flex h-[86px] w-[116px] items-center justify-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 rounded-full blur-xl transition-opacity duration-280 group-hover:opacity-90"
          style={{ background: "var(--zone-accent-soft)", opacity: dragging ? 1 : 0.55 }}
        />

        {/* Back Print */}
        <div
          className="absolute h-[62px] w-[58px] rounded-[11px] p-1.5 transition-transform duration-280 group-hover:-translate-x-4 group-hover:-rotate-[12deg]"
          style={{
            background: "var(--emblem-paper-back)",
            border: "1px solid var(--hairline-strong)",
            transform: dragging ? "rotate(-2deg)" : "translateX(-10px) rotate(-7deg)",
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        >
          <div className="h-full w-full rounded-[7px]" style={{ background: "var(--zone-accent-soft)" }} />
        </div>

        {/* Front Fine-Art Print */}
        <div
          className="relative z-10 flex h-[66px] w-[64px] flex-col rounded-[11px] p-1.5 pb-2.5 transition-transform duration-280 group-hover:translate-x-2 group-hover:-translate-y-1.5 group-hover:rotate-[5deg]"
          style={{
            background: "var(--emblem-paper)",
            border: "1px solid var(--glass-border)",
            boxShadow:
              "0 14px 28px -10px rgba(42, 32, 22, 0.22), inset 0 1px 0 rgba(255,255,255,0.85)",
            transform: dragging ? "scale(1.06)" : "translateX(6px) rotate(3deg)",
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        >
          <svg viewBox="0 0 60 44" className="h-full w-full rounded-[6px]" style={{ background: "var(--zone-accent-soft)" }}>
            <circle cx="43" cy="13" r="4.5" fill="var(--zone-accent)" opacity="0.55" />
            <path d="M0 44 L19 21 L34 35 L44 26 L60 44 Z" fill="var(--zone-accent)" opacity="0.72" />
          </svg>
        </div>
      </div>
    );
  }

  if (kind === "video") {
    // Architectural cinema film frame with side sprocket notches and crisp play glyph
    return (
      <div aria-hidden="true" className="relative flex h-[86px] w-[124px] items-center justify-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 rounded-full blur-xl transition-opacity duration-280 group-hover:opacity-95"
          style={{ background: "var(--zone-accent-soft)", opacity: dragging ? 1 : 0.6 }}
        />

        {/* Back Film Frame */}
        <div
          className="absolute h-[54px] w-[84px] rounded-[11px] transition-transform duration-280 group-hover:-translate-x-3 group-hover:-translate-y-2 group-hover:-rotate-[6deg]"
          style={{
            background: "var(--emblem-paper-back)",
            border: "1px solid var(--hairline-strong)",
            boxShadow: "0 8px 18px -8px rgba(32, 52, 44, 0.16)",
            transform: dragging ? "rotate(0deg)" : "translate(-7px, -5px) rotate(-4deg)",
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        />

        {/* Front Cinema Frame */}
        <div
          className="relative z-10 flex h-[58px] w-[92px] items-center justify-between rounded-[12px] px-2 py-2 transition-transform duration-280 group-hover:translate-x-1.5 group-hover:-translate-y-1 group-hover:rotate-[2deg]"
          style={{
            background: "var(--emblem-paper)",
            border: "1px solid var(--glass-border)",
            boxShadow:
              "0 14px 28px -10px rgba(32, 52, 44, 0.22), inset 0 1px 0 rgba(255,255,255,0.88)",
            transform: dragging ? "scale(1.06)" : "translate(4px, 3px)",
            transitionTimingFunction: "var(--ease-drawer)",
          }}
        >
          {/* Left Sprocket Holes */}
          <div className="flex h-full flex-col justify-between py-0.5">
            {[0, 1, 2].map((n) => (
              <span
                key={n}
                className="h-[6px] w-[4px] rounded-[1.5px]"
                style={{ background: "var(--emblem-line)" }}
              />
            ))}
          </div>

          {/* Center Play Viewport */}
          <div
            className="flex h-[40px] w-[58px] items-center justify-center rounded-[7px]"
            style={{ background: "var(--zone-accent-soft)" }}
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5 translate-x-[1px]">
              <path d="M7 5.5v13l11-6.5-11-6.5z" fill="var(--zone-accent)" />
            </svg>
          </div>

          {/* Right Sprocket Holes */}
          <div className="flex h-full flex-col justify-between py-0.5">
            {[0, 1, 2].map((n) => (
              <span
                key={n}
                className="h-[6px] w-[4px] rounded-[1.5px]"
                style={{ background: "var(--emblem-line)" }}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Audio Studio: Acoustic frosted medallion + 7 Pine-Sage breathing harmonic wave bars
  const bars = [
    { h: 16, delay: "0s" },
    { h: 28, delay: "0.22s" },
    { h: 20, delay: "0.45s" },
    { h: 36, delay: "0.12s" },
    { h: 24, delay: "0.38s" },
    { h: 30, delay: "0.58s" },
    { h: 16, delay: "0.28s" },
  ];

  return (
    <div aria-hidden="true" className="relative flex h-[86px] w-[112px] items-center justify-center">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-1 rounded-full blur-xl transition-opacity duration-280 group-hover:opacity-95"
        style={{ background: "var(--zone-accent-soft)", opacity: dragging ? 1 : 0.6 }}
      />

      {/* Outer subtle acoustic ring */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-[76px] w-[76px] rounded-full transition-transform duration-280 group-hover:scale-110"
        style={{
          border: "1px solid var(--zone-accent-border)",
          opacity: dragging ? 0.9 : 0.55,
          transitionTimingFunction: "var(--ease-drawer)",
        }}
      />

      {/* Inner frosted acoustic disc */}
      <div
        className="relative z-10 flex h-[64px] w-[64px] items-center justify-center gap-[3.5px] rounded-full transition-transform duration-260 group-hover:-translate-y-1 group-hover:scale-[1.04]"
        style={{
          background: "var(--emblem-paper)",
          border: "1px solid var(--glass-border)",
          boxShadow:
            "0 14px 28px -10px rgba(32, 52, 44, 0.22), inset 0 1px 0 rgba(255,255,255,0.88)",
          transform: dragging ? "scale(1.08)" : undefined,
          transitionTimingFunction: "var(--ease-drawer)",
        }}
      >
        {bars.map((b, i) => (
          <span
            key={i}
            className="animate-wave-bar w-[3px] rounded-full"
            style={{
              height: `${b.h}px`,
              background: "var(--zone-accent)",
              animationDelay: b.delay,
              opacity: i === 3 ? 1 : 0.78,
            }}
          />
        ))}
      </div>
    </div>
  );
};
