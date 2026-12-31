// Colour carries meaning only. Everything secondary is the terminal's own dim.
export const AMBER = '#E8A951'; // the selection marker and the prompt
export const SUCCESS = '#3FB950'; // success and additions
export const ERROR = '#F85149'; // errors and removals; always with ✗ or -, never colour alone

// Each inspector's identity, from the logo's dots, only on its name, face and dot. Kerckhoffs's
// green and Erlang's red are the logo's deeper shades, apart from the brighter success and error.
export type Inspector = 'itten' | 'kerckhoffs' | 'erlang';
export const INSPECTORS: Record<Inspector, { name: string; label: string; check: string; color: string | undefined }> = {
  itten: { name: 'Itten', label: 'design (Itten)', check: 'the design check', color: undefined }, // the first dot takes the terminal's foreground, as in the header
  kerckhoffs: { name: 'Kerckhoffs', label: 'security (Kerckhoffs)', check: 'the security check', color: '#1F8F52' },
  erlang: { name: 'Erlang', label: 'load (Erlang)', check: 'the load check', color: '#C1282D' },
};

// Trimates is the one who finds, tries, fixes and asks: a name is only ever a label on one of its checks.
const known = (id: string) => (Object.hasOwn(INSPECTORS, id) ? INSPECTORS[id as Inspector] : undefined);
export const tradeNamed = (i: Inspector) => INSPECTORS[i].label;
export const theCheck = (check: { id: string; name: string }) => known(check.id)?.check ?? `the ${check.name} check`;
export const checkNamed = (check: { id: string; name: string }) => (known(check.id) ? `${theCheck(check)} (${check.name})` : theCheck(check));
export function checksNamed(ids: Inspector[]): string {
  if (ids.length === 1) return checkNamed({ id: ids[0]!, name: INSPECTORS[ids[0]!].name });
  return ids.length ? `the ${ids.slice(0, -1).map(tradeNamed).join(', ')} and ${tradeNamed(ids.at(-1)!)} checks` : '';
}
export const capital = (s: string) => `${s.slice(0, 1).toUpperCase()}${s.slice(1)}`;

// Blocks that set their own background also set their own text colour, so they read the same on
// a light terminal and a dark one.
export const CODE = { bg: '#262626', fg: '#D4D4D4', keyword: '#79B8FF', string: '#E3A86F', number: '#B5CEA8', comment: '#8B8B8B' };
export const INLINE_CODE = '#79B8FF';
export const DIFF = { addBg: '#1E3A24', removeBg: '#4A1F1F', fg: '#E6E6E6', gutter: '#8B8B8B' };

// Wrapped prose stops here however wide the terminal is.
export const PROSE_WIDTH = 76;

// Every line keeps two columns free on the left and one on the right.
export const MARGIN = { left: 2, right: 1 } as const;
export const contentWidth = (columns: number) => Math.max(1, columns - MARGIN.left - MARGIN.right);

// The faint band behind the user's own messages. It sets its text colour too, so it reads the same on light and dark terminals.
// A pure grey, so a 256-colour terminal such as Terminal.app falls back to its grey ramp (236) and not to a much lighter cube colour.
export const USER_BAND = { bg: '#2E2E2E', fg: '#E6E6E6' };
