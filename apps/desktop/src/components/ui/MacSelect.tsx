import React from "react";
import { ChevronDown } from "lucide-react";

interface SelectOption {
  value: string | number;
  label: string;
}

interface MacSelectProps {
  label?: string;
  value: string | number;
  onChange: (value: string) => void;
  options: SelectOption[];
  className?: string;
}

export const MacSelect: React.FC<MacSelectProps> = ({
  label,
  value,
  onChange,
  options,
  className = "",
}) => {
  return (
    <label className={`inline-flex items-center gap-2.5 text-[13px] ${className}`}>
      {label && (
        <span className="font-medium whitespace-nowrap" style={{ color: "var(--ink-secondary)" }}>
          {label}
        </span>
      )}
      <span className="relative inline-flex items-center">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="mac-select cursor-pointer appearance-none rounded-full py-1.5 pr-8 pl-3.5 text-[12.5px] font-medium"
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown
          size={13}
          className="pointer-events-none absolute right-2.5 opacity-60"
          style={{ color: "var(--ink-primary)" }}
        />
      </span>
    </label>
  );
};
