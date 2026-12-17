import { Text, useInput, usePaste } from 'ink';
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
  useInput(
    (input, key) => {
      if (key.return) return onSubmit(value);
      if (key.escape) return onCancel?.();
      if (key.backspace || key.delete) return onChange(value.slice(0, -1));
      if (key.ctrl || key.meta || key.tab || key.upArrow || key.downArrow || key.leftArrow || key.rightArrow) return;
      onChange(value + input.replace(/[\r\n]/g, ''));
    },
    { isActive: active },
  );
  // A pasted key arrives whole; its line breaks are never part of it.
  usePaste((text) => onChange(value + (mask ? text.replace(/\s/g, '') : text.replace(/\r?\n/g, ' '))), { isActive: active });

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
