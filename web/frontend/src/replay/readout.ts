// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * A figure as the replay's instruments print it: a true minus (U+2212, as
 * wide as the plus in tabular figures, so a sign change does not shift the
 * row) and no "-0.0" or "+0.0" — a reading that rounds to zero has no sign to
 * show. Takes an already formatted figure (`FormattedValue.formatted`).
 */
export function signedFigure(figure: string): string {
  if (!/[1-9]/.test(figure)) return figure.replace(/^[+-]/, '');
  return figure.replace(/^-/, '−');
}
