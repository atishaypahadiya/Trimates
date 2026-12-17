import { Text, useInput, usePaste } from 'ink';
import { useRef } from 'react';
import { printable } from './printable.js';

const MASK_SHOWN = 32;

export function TextInput({
  value,
  onChange,
  onSubmit,
  onCancel,
  mask = false,
  active = true,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onCancel?: () => void;
  mask?: boolean;
  active?: boolean;
}) {
  // Keys can arrive faster than the screen redraws; each must build on the one before, not on the last render.
  const latest = useRef(value);
  latest.current = value;
  const change = (next: string) => {
    latest.current = next;
    onChange(next);
  };
  useInput(
    (input, key) => {
      if (key.return) return onSubmit(latest.current);
      if (key.escape) return onCancel?.();
      if (key.backspace || key.delete) return change(latest.current.slice(0, -1));
      if (key.ctrl || key.meta || key.tab || key.upArrow || key.downArrow || key.leftArrow || key.rightArrow) return;
      // Over a slow link, typed text and its Enter can arrive in one read.
      const enter = input.search(/[\r\n]/);
      if (enter === -1) return change(latest.current + input);
      change(latest.current + input.slice(0, enter));
      onSubmit(latest.current);
    },
    { isActive: active },
  );
  // A pasted key arrives whole; its line breaks are never part of it.
  usePaste((text) => change(latest.current + (mask ? text.replace(/\s/g, '') : text.replace(/\r?\n/g, ' '))), { isActive: active });

  if (mask) {
    const dots = '•'.repeat(Math.min(value.length, MASK_SHOWN)) + (value.length > MASK_SHOWN ? '…' : '');
    return (
      <Text>
        {dots}
        <Text inverse> </Text>
        {value.length > 0 && <Text dimColor>{`  ${value.length} characters`}</Text>}
      </Text>
    );
  }
  return (
    <Text>
      {printable(value)}
      <Text inverse> </Text>
    </Text>
  );
}
