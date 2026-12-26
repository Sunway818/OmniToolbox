import React from "react";

interface MacToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  ariaLabel?: string;
}

export const MacToggle: React.FC<MacToggleProps> = ({
  checked,
  onChange,
  label,
  disabled = false,
  ariaLabel,
}) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className="group inline-flex cursor-pointer items-center gap-2.5 rounded-full px-1 py-0.5 select-none transition-opacity duration-150 disabled:cursor-not-allowed disabled:opacity-45"
    >
      <span
        className="relative inline-flex h-[22px] w-[40px] shrink-0 items-center rounded-full p-[2px] transition-[background-color,filter,transform] duration-160 group-hover:not-disabled:brightness-95 group-active:not-disabled:scale-[0.96]"
        style={{
          background: checked ? "var(--accent-active)" : "var(--hairline-strong)",
        }}
      >
        <span
          aria-hidden="true"
          className="h-[18px] w-[18px] rounded-full bg-white shadow-sm dark:bg-[#1c1814]"
          style={{
            transform: checked ? "translateX(18px)" : "translateX(0px)",
            transition: "transform 200ms var(--ease-drawer)",
          }}
        />
      </span>
      <span
        className="text-[13px] font-medium transition-colors duration-150 group-hover:not-disabled:text-[var(--ink-primary)]"
        style={{ color: "var(--ink-secondary)" }}
      >
        {label}
      </span>
    </button>
  );
};
