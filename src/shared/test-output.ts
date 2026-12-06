export type TestStatus = "pass" | "fail" | "skip" | "todo";

export type TestCaseResult = {
  id: string;
  name: string;
  status: TestStatus;
  duration?: string;
  /** Error excerpt / stack trace for failing tests. */
  detail?: string;
};

export type ParsedTestRun = {
  cases: TestCaseResult[];
  passed: number;
  failed: number;
  skipped: number;
  todo: number;
  total: number;
  duration?: string;
  expectCalls?: number;
  /** Non-banner stdout lines (e.g. console.log calls inside tests). */
  consoleOutput?: string;
};

const stripNonCode = (source: string) =>
  source.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match) => (match === '"bun:test"' || match === "'bun:test'" ? match : " "),
  );

/** True when `content` imports or requires `bun:test` at runtime (ignoring comments, strings, and type-only imports). */
export const usesBunTest = (content: string): boolean => {
  if (!content.includes("bun:test")) return false;
  const code = stripNonCode(content);
  return (
    /(?:^|[;\n\r])\s*(?:import|export)(?!\s+type\b)(?:\s+|(?=[{*]))[^"'`]*?\bfrom\s*["']bun:test["']/.test(
      code,
    ) ||
    /(?:^|[;\n\r])\s*import\s*["']bun:test["']/.test(code) ||
    /\b(?:import|require)\s*\(\s*["']bun:test["']\s*\)/.test(code)
  );
};

// Strip ANSI escape codes in case a runner ever outputs color.
// oxlint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*m/g;
const stripAnsi = (text: string) => text.replace(ANSI_RE, "");

const TEST_LINE_RE =
  /^\s*(?:\((pass|fail|skip|todo)\)|([✓✗»✎]))\s+(.+?)(?:\s+\[([0-9.]+(?:ms|s))\])?\s*$/;

const SUMMARY_COUNT_RE = /^\s*(\d+)\s+(pass|fail|skip|todo)\s*$/;
const EXPECT_CALLS_RE = /^\s*(\d+)\s+expect\(\)\s+calls?\s*$/;
const RAN_SUMMARY_RE = /^\s*Ran\s+\d+\s+tests?\s+across\s+\d+\s+files?\.\s*(?:\[([^\]]+)\])?\s*$/;
const BUN_BANNER_RE = /^bun test v\S+/;
/** File header line emitted by bun test before each file's results, e.g. `foo.test.ts:`. */
const FILE_HEADER_RE = /^[^\s][^:]*\.(?:[cm]?[jt]sx?):$/;

const SYMBOL_STATUS: Record<string, TestStatus> = {
  "✓": "pass",
  "✗": "fail",
  "»": "skip",
  "✎": "todo",
};

const trimBlankEdges = (lines: string[]): string[] => {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === "") start++;
  while (end > start && lines[end - 1]!.trim() === "") end--;
  return lines.slice(start, end);
};

/**
 * Parse `bun test` stdout + stderr into structured test cases and per-failure
 * error messages. Returns `undefined` when the output does not look like a
 * structured `bun test` run (e.g. a normal script or a pre-test syntax error).
 */
export const parseTestOutput = (stdout: string, stderr: string): ParsedTestRun | undefined => {
  if (!stderr.trim()) return undefined;
  const cleanErr = stripAnsi(stderr);
  const stderrLines = cleanErr.split(/\r?\n/);

  const cases: TestCaseResult[] = [];
  let detailBuffer: string[] = [];
  let summaryDuration: string | undefined;
  let summaryCount = 0;
  let expectCalls: number | undefined;
  let inSummary = false;

  for (const rawLine of stderrLines) {
    if (inSummary) {
      const ranMatch = RAN_SUMMARY_RE.exec(rawLine);
      if (ranMatch) {
        summaryCount++;
        summaryDuration = summaryCount === 1 ? ranMatch[1] : undefined;
        continue;
      }
      const expMatch = EXPECT_CALLS_RE.exec(rawLine);
      if (expMatch) {
        expectCalls = (expectCalls ?? 0) + Number(expMatch[1]);
        continue;
      }
      if (SUMMARY_COUNT_RE.test(rawLine) || rawLine.trim() === "") continue;
      // More tests from a second file or block follow.
      inSummary = false;
    }

    const testMatch = TEST_LINE_RE.exec(rawLine);
    if (testMatch) {
      const status = (testMatch[1] as TestStatus | undefined) ?? SYMBOL_STATUS[testMatch[2]!]!;
      const name = testMatch[3]!.trim();
      const duration = testMatch[4];
      const cleanedDetail = trimBlankEdges(detailBuffer);
      const detail =
        status === "fail" && cleanedDetail.length > 0 ? cleanedDetail.join("\n") : undefined;
      cases.push({
        id: `${cases.length}:${name}`,
        name,
        status,
        ...(duration && { duration }),
        ...(detail && { detail }),
      });
      detailBuffer = [];
      continue;
    }

    if (cases.length > 0 && (SUMMARY_COUNT_RE.test(rawLine) || RAN_SUMMARY_RE.test(rawLine))) {
      inSummary = true;
      const ranMatch = RAN_SUMMARY_RE.exec(rawLine);
      if (ranMatch) {
        summaryCount++;
        summaryDuration = summaryCount === 1 ? ranMatch[1] : undefined;
      }
      detailBuffer = [];
      continue;
    }

    // Drop the leading file header line (e.g. `../../../../tmp/.scratch.panqe-run-....ts:`)
    // so failure details start directly at the source excerpt / error message.
    if (
      detailBuffer.length === 0 &&
      (rawLine.trim() === "" || FILE_HEADER_RE.test(rawLine.trim()))
    ) {
      continue;
    }

    detailBuffer.push(rawLine);
  }

  if (cases.length === 0) return undefined;

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let todo = 0;
  for (const c of cases) {
    if (c.status === "pass") passed++;
    else if (c.status === "fail") failed++;
    else if (c.status === "skip") skipped++;
    else todo++;
  }

  const consoleLines = trimBlankEdges(
    stripAnsi(stdout)
      .split(/\r?\n/)
      .filter((line) => !BUN_BANNER_RE.test(line.trim())),
  );
  const consoleOutput = consoleLines.length > 0 ? consoleLines.join("\n") : undefined;

  return {
    cases,
    passed,
    failed,
    skipped,
    todo,
    total: cases.length,
    ...(summaryDuration && { duration: summaryDuration }),
    ...(expectCalls !== undefined && { expectCalls }),
    ...(consoleOutput && { consoleOutput }),
  };
};
