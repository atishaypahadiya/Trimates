// Colour carries meaning only. Everything secondary is the terminal's own dim.
export const AMBER = '#E8A951'; // the selection marker and the prompt
export const SUCCESS = '#3FB950'; // success and additions
export const ERROR = '#F85149'; // errors and removals; always with ✗ or -, never colour alone

// Each inspector's identity, from the logo's dots, only on its name, face and dot. Kerckhoffs's
// green and Erlang's red are the logo's deeper shades, apart from the brighter success and error.
export type Inspector = 'itten' | 'kerckhoffs' | 'erlang';
export const INSPECTORS: Record<Inspector, { name: string; color: string | undefined }> = {
  itten: { name: 'Itten', color: undefined }, // the first dot takes the terminal's foreground, as in the header
  kerckhoffs: { name: 'Kerckhoffs', color: '#1F8F52' },
  erlang: { name: 'Erlang', color: '#C1282D' },
};

// Blocks that set their own background also set their own text colour, so they read the same on
// a light terminal and a dark one.
export const CODE = { bg: '#262626', fg: '#D4D4D4', keyword: '#79B8FF', string: '#E3A86F', number: '#B5CEA8', comment: '#8B8B8B' };
export const INLINE_CODE = '#79B8FF';
export const DIFF = { addBg: '#1E3A24', removeBg: '#4A1F1F', fg: '#E6E6E6', gutter: '#8B8B8B' };

// Wrapped prose stops here however wide the terminal is.
export const PROSE_WIDTH = 76;
