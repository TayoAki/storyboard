"use client";

import { useEffect, useState } from "react";
import { NumberInput, type NumberInputProps } from "@/components/ui";

/**
 * A whole number between min and max. What is typed stays as typed until it
 * is a valid number (clearing the box to type "30" does not turn into "130");
 * leaving the box puts the last valid number back.
 */
export function WholeNumber({ value, onValue, min, max, onBlur, ...rest }: Omit<NumberInputProps, "value" | "onChange" | "min" | "max"> & { value: number; onValue: (value: number) => void; min: number; max: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText((now) => (Number(now) === value ? now : String(value))), [value]);
  return (
    <NumberInput
      {...rest}
      min={min}
      max={max}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        const next = Number(event.target.value);
        if (event.target.value.trim() && Number.isInteger(next) && next >= min && next <= max) onValue(next);
      }}
      onBlur={(event) => {
        setText(String(value));
        onBlur?.(event);
      }}
    />
  );
}
