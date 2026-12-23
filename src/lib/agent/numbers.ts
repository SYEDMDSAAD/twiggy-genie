const NUMBERS: Record<string, number> = {
  one: 1,
  ek: 1,
  two: 2,
  do: 2,
  couple: 2,
  three: 3,
  teen: 3,
  four: 4,
  char: 4,
  five: 5,
  paanch: 5,
  six: 6,
  ten: 10,
  das: 10,
};

/** For use inside a regular expression: a number as digits or as a word, in English or Hinglish. */
export const N = `(\\d+|${Object.keys(NUMBERS).join("|")})`;
export const num = (word: string | undefined) =>
  word === undefined ? undefined : /^\d+$/.test(word) ? Number(word) : NUMBERS[word.toLowerCase()];
