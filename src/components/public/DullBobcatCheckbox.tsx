/*
 * From Uiverse.io by krlozCJ - https://uiverse.io/krlozCJ/dull-bobcat-80
 * MIT License, Copyright (c) krlozCJ (Carlos Juárez)
 */

"use client";

import type { CSSProperties } from "react";
import styles from "./DullBobcatCheckbox.module.css";

export interface DullBobcatCheckboxProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  readOnly?: boolean;
  /** Diameter in pixels (defaults to 50px like original Uiverse element) */
  size?: number;
  className?: string;
  ariaLabel?: string;
  /**
   * Render as a non-interactive visual indicator (e.g. inside a parent <button>)
   * to preserve valid HTML while keeping the exact Uiverse look and 0.3s animation.
   */
  asIndicator?: boolean;
}

export function DullBobcatCheckbox({
  checked,
  defaultChecked,
  onChange,
  disabled = false,
  readOnly = false,
  size = 50,
  className = "",
  ariaLabel,
  asIndicator = false,
}: DullBobcatCheckboxProps) {
  const customStyle = { "--size": `${size}px` } as CSSProperties;

  const checkmarkNode = (
    <div className={styles.checkmark}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 512 512"
        aria-hidden="true"
      >
        <title>Checkmark</title>
        <path
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="32"
          d="M416 128L192 384l-96-96"
        />
      </svg>
    </div>
  );

  if (asIndicator) {
    return (
      <span
        aria-hidden="true"
        data-checked={checked ? "true" : "false"}
        style={customStyle}
        className={`${styles.container} pointer-events-none ${className}`.trim()}
      >
        {checkmarkNode}
      </span>
    );
  }

  return (
    <label
      style={customStyle}
      className={`${styles.container} ${disabled ? "opacity-50 pointer-events-none" : ""} ${className}`.trim()}
    >
      <input
        type="checkbox"
        checked={checked}
        defaultChecked={defaultChecked}
        disabled={disabled}
        readOnly={readOnly || (!onChange && checked !== undefined)}
        aria-label={ariaLabel}
        onChange={onChange ? (e) => onChange(e.target.checked) : undefined}
      />
      {checkmarkNode}
    </label>
  );
}
