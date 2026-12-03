/*
 * From Uiverse.io by garerim - https://uiverse.io/garerim/bitter-donkey-79
 * MIT License, Copyright (c) garerim (Matheo GARERI)
 */

"use client";

import { forwardRef, type InputHTMLAttributes } from "react";
import styles from "./BitterDonkeyInput.module.css";

export interface BitterDonkeyInputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

export const BitterDonkeyInput = forwardRef<HTMLInputElement, BitterDonkeyInputProps>(
  function BitterDonkeyInput({ invalid = false, className = "", type = "text", ...props }, ref) {
    return (
      <input
        ref={ref}
        type={type}
        aria-invalid={invalid || props["aria-invalid"]}
        className={`${styles.input} ${invalid ? styles.inputInvalid : ""} ${className}`.trim()}
        {...props}
      />
    );
  }
);
