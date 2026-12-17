import { useWindowSize } from 'ink';
import { headerLines } from './header-lines.js';
import { LinesView } from './lines.js';

export function Header({ version }: { version: string }) {
  const { columns } = useWindowSize();
  return <LinesView lines={headerLines(columns, version)} />;
}
