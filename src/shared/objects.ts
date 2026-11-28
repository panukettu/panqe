export type PlainObject = Record<string, unknown>;

export const isPlainObject = (value: unknown): value is PlainObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * `over` laid onto `base`: objects merge key by key, anything else (arrays
 * included) replaces. `__proto__` keys are skipped so JSON can't set a prototype.
 */
export const mergeDeep = <T>(base: T, over: unknown): T => {
  if (over === undefined) return base;
  if (!isPlainObject(base) || !isPlainObject(over)) return over as T;
  const merged: PlainObject = { ...base };
  for (const [key, value] of Object.entries(over)) {
    if (key !== "__proto__") merged[key] = mergeDeep(merged[key], value);
  }
  return merged as T;
};
