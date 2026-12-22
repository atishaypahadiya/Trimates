import { Box, Text, useInput, useWindowSize } from 'ink';
import { useEffect, useRef, useState } from 'react';
import type { Decision, PermissionRequest } from '../tools/permissions.js';
import { exactWrap, lineText, wrap } from './lines.js';
import { printable } from './printable.js';
import { type Option, Select } from './select.js';
import { contentWidth, ERROR } from './theme.js';

export type Answer = 'yes' | 'always' | 'no';

const ANSWERS: { value: Answer; label: string }[] = [
  { value: 'yes', label: 'Yes' },
  { value: 'always', label: "Yes, and don't ask again for this" },
  { value: 'no', label: 'No, and tell Trimates what to do instead' },
];

const HINT = '↑↓ or a number to choose · enter to confirm · esc for No';

// Asked before Trimates starts a VM, hands a fix to the agent or merges. The border sets the question
// apart from the conversation above it; Esc is No.
export function Permission({ question, detail, onAnswer }: { question: string; detail?: string; onAnswer: (answer: Answer) => void }) {
  const columns = contentWidth(useWindowSize().columns);
  const widest = Math.max(question.length, detail?.length ?? 0, ...ANSWERS.map((a) => a.label.length + 5), 46);
  const width = Math.min(columns, widest + 4);
  return (
    <Box borderStyle="round" borderDimColor paddingX={1} flexDirection="column" width={width}>
      <Text>{printable(question)}</Text>
      {detail && <Text dimColor>{printable(detail)}</Text>}
      <Text> </Text>
      <Select options={ANSWERS} onSelect={onAnswer} onCancel={() => onAnswer('no')} hint={HINT} width={width - 4} />
    </Box>
  );
}

// The box takes no answer until the keys have been quiet this long, so what was being typed when it
// appeared cannot answer it. Esc, which can only say No, works at once.
export const ANSWER_GUARD_MS = 500;

// Asked before Trimates runs a command that can change something. A dangerous one says why in red and
// cannot become a rule; Esc is No.
export function CommandPermission({ request, onAnswer }: { request: PermissionRequest; onAnswer: (decision: Decision) => void }) {
  const columns = contentWidth(useWindowSize().columns);
  const [ready, setReady] = useState(false);
  const [details, setDetails] = useState(false);
  const timer = useRef<NodeJS.Timeout | undefined>(undefined);
  const arm = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setReady(true), ANSWER_GUARD_MS);
  };
  // Each new question starts guarded, even in the same box.
  useEffect(() => {
    setReady(false);
    arm();
    return () => clearTimeout(timer.current);
  }, [request]);
  useInput(
    (_input, key) => {
      if (key.escape) return onAnswer('no');
      arm();
    },
    { isActive: !ready },
  );
  useInput(
    (input, key) => {
      if (key.ctrl && input === 'o') setDetails((open) => !open);
    },
    { isActive: Boolean(request.facts && request.reason) },
  );
  const options: Option<Decision>[] =
    request.tier === 3
      ? [
          { value: 'once', label: 'Yes, run once' },
          { value: 'no', label: 'No' },
        ]
      : [
          { value: 'once', label: 'Yes' },
          ...(request.always ? [{ value: 'always' as const, label: printable(request.always) }] : request.prefix ? [{ value: 'always' as const, label: `Yes, and don't ask again for "${printable(request.prefix)}" in this session` }] : []),
          { value: 'no', label: 'No, and tell Trimates what to do instead' },
        ];
  const facts = request.facts?.map(([label, text]) => [printable(label), printable(text)] as const);
  const command = facts ? [] : request.command.split('\n').map((l) => printable(l));
  const labelWidth = Math.max(0, ...(facts ?? []).map(([label]) => label.length)) + 2;
  const warning = request.tier === 3 ? `✗ This command ${printable(request.why ?? 'can do lasting damage')}` : '';
  // With facts, the reason is the details behind them, shown only when asked for.
  const reason = request.reason && (!facts || details) ? printable(request.reason) : undefined;
  const more = facts && request.reason ? (details ? 'ctrl+o to hide the details' : 'ctrl+o for the details') : '';
  const widest = Math.max(...command.map((l) => l.length + 2), ...(facts ?? []).map(([, text]) => labelWidth + text.length + 2), (request.cwd && !facts ? request.cwd.length + 5 : 0), (request.reason && !facts ? request.reason.length + 2 : 0), (request.title?.length ?? 0), warning.length, ...options.map((o) => o.label.length + 5), HINT.length);
  const width = Math.min(columns, widest + 4);
  // Wrapped here, inside the border, its padding and the indent: Ink would start a line broken at a space with
  // that space, and give no wrapped line the indent the first one has.
  const room = Math.max(1, width - 4 - 2);
  const indented = (text: string) => wrap([{ text }], room).map((line) => `  ${lineText(line)}`);
  const commandLines = command.flatMap((line) => exactWrap([{ text: line }], room).map((l) => `  ${lineText(l)}`));
  // Each fact's text wraps under itself, clear of the labels, when there is room for that.
  const hang = room - labelWidth >= 20 ? labelWidth : 0;
  const factLines = (facts ?? []).flatMap(([label, text]) =>
    wrap([{ text }], room - hang).map((line, i) => ({ label: i === 0 ? label.padEnd(hang ? labelWidth : label.length + 1) : ' '.repeat(hang), text: lineText(line) })),
  );
  return (
    <Box borderStyle="round" borderDimColor paddingX={1} flexDirection="column" width={width}>
      {warning && <Text color={ERROR}>{warning}</Text>}
      {warning && <Text> </Text>}
      <Text>{request.title ? printable(request.title) : 'Run this command?'}</Text>
      <Text> </Text>
      {commandLines.map((line, i) => (
        <Text key={i}>{line}</Text>
      ))}
      {factLines.map((line, i) => (
        <Text key={`fact${i}`}>
          {'  '}
          <Text dimColor>{line.label}</Text>
          {line.text}
        </Text>
      ))}
      {[...(request.cwd && !facts ? indented(`in ${printable(request.cwd)}`) : []), ...(facts && reason ? [' '] : []), ...(reason ? indented(reason) : []), ...(more ? [' ', `  ${more}`] : [])].map((line, i) => (
        <Text key={`dim${i}`} dimColor>
          {line}
        </Text>
      ))}
      <Text> </Text>
      <Select options={options} onSelect={onAnswer} onCancel={() => onAnswer('no')} hint={HINT} active={ready} width={width - 4} />
    </Box>
  );
}
