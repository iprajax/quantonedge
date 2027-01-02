import React, { useEffect, useState } from 'react';

interface NumberInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min'> {
  value: number | null;
  min?: number;
  onChange: (value: number) => void;
}

/** A number box that can be emptied while typing; leaving it empty or below `min` brings the last good value back. */
export const NumberInput: React.FC<NumberInputProps> = ({ value, min = 1, onChange, ...rest }) => {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => {
    setText((t) => (value != null && t !== '' && Number(t) === value ? t : value == null ? '' : String(value)));
  }, [value]);

  return (
    <input
      {...rest}
      type="number"
      min={min}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== '' && n >= min) onChange(n);
      }}
      onBlur={() => setText(value == null ? '' : String(value))}
    />
  );
};
