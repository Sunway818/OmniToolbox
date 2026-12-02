import React from "react";

interface MacToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}

export const MacToggle: React.FC<MacToggleProps> = ({ checked, onChange, label }) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex cursor-pointer items-center gap-2.5 select-none"
    >
      <span
        className="relative inline-flex h-[22px] w-[40px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-250"
        style={{
          background: checked ? "var(--accent-active)" : "var(--hairline-strong)",
        }}
      >
        <span
          className="h-[18px] w-[18px] rounded-full bg-white shadow-sm dark:bg-[#1c1814]"
          style={{
            transform: checked ? "translateX(18px)" : "translateX(0px)",
            transition: "transform 380ms var(--spring-snappy)",
          }}
        />
      </span>
      <span className="text-[13px] font-medium" style={{ color: "var(--ink-secondary)" }}>
        {label}
      </span>
    </button>
  );
};
