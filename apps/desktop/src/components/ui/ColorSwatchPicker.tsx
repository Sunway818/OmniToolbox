import React, { useId } from "react";

const PRESET_COLORS = [
  { hex: "#1D1D1F", name: "深炭黑" },
  { hex: "#685F55", name: "暖岩灰" },
  { hex: "#B4533C", name: "印章红" },
  { hex: "#365B78", name: "商务蓝" },
  { hex: "#2D6652", name: "松石绿" },
];

interface ColorSwatchPickerProps {
  label?: string;
  value: string;
  onChange: (hex: string) => void;
}

export const ColorSwatchPicker: React.FC<ColorSwatchPickerProps> = ({
  label = "颜色",
  value,
  onChange,
}) => {
  const groupLabelId = useId();
  const normalized = value.toUpperCase();
  const isCustomActive = !PRESET_COLORS.some((c) => c.hex === normalized);

  return (
    <div className="inline-flex items-center gap-2 text-[13px]">
      {label && (
        <span
          id={groupLabelId}
          className="font-medium whitespace-nowrap"
          style={{ color: "var(--ink-secondary)" }}
        >
          {label}
        </span>
      )}
      <div
        role="radiogroup"
        aria-labelledby={label ? groupLabelId : undefined}
        aria-label={!label ? "选择颜色" : undefined}
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-1"
        style={{
          background: "var(--glass-well)",
          border: "1px solid var(--hairline)",
        }}
      >
        {PRESET_COLORS.map((c) => {
          const active = normalized === c.hex;
          return (
            <button
              key={c.hex}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(c.hex)}
              title={`${c.name} (${c.hex})`}
              aria-label={c.name}
              className="focus-ring-outline h-5 w-5 cursor-pointer rounded-full transition-transform duration-150 hover:scale-110"
              style={{
                background: c.hex,
                boxShadow: active
                  ? "0 0 0 2px var(--glass-elevated), 0 0 0 3.5px var(--zone-accent)"
                  : "inset 0 0 0 1px rgba(0,0,0,0.16)",
              }}
            />
          );
        })}

        <label
          className="relative ml-0.5 inline-flex h-5 w-5 cursor-pointer items-center justify-center overflow-hidden rounded-full transition-transform duration-150 hover:scale-110 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--accent-bar)]"
          title="自定义颜色"
          style={{
            background:
              "conic-gradient(from 0deg, #ef4444, #f59e0b, #10b981, #3b82f6, #8b5cf6, #ef4444)",
            boxShadow: isCustomActive
              ? "0 0 0 2px var(--glass-elevated), 0 0 0 3.5px var(--zone-accent)"
              : "inset 0 0 0 1px rgba(0,0,0,0.16)",
          }}
        >
          <input
            type="color"
            name="custom-swatch-color"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            aria-label="选择自定义颜色"
          />
        </label>

        <span
          className="tabular-nums pr-1 pl-0.5 text-[11px] font-medium uppercase"
          style={{ color: "var(--ink-muted)" }}
        >
          {normalized}
        </span>
      </div>
    </div>
  );
};
