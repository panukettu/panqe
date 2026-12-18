import type { ChangeDesc, Text } from "@codemirror/state";

/** Only edits touching a possible fence marker can change the virtual file's language.
 * Line splits and joins can expose a marker, so always rescan those. */
export const mayChangeFences = (before: Text, after: Text, changes: ChangeDesc): boolean => {
  const touchesMarker = (doc: Text, from: number, to: number) => {
    const line = doc.lineAt(from);
    return to > line.to || /^ {0,3}(`{3}|~{3})/.test(line.text);
  };
  let scan = false;
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    scan ||= touchesMarker(before, fromA, toA) || touchesMarker(after, fromB, toB);
  });
  return scan;
};
