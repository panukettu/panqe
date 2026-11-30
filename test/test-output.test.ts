import { describe, expect, test } from "bun:test";
import { parseTestOutput } from "../src/shared/test-output";

describe("parseTestOutput", () => {
  test("parses passing bun:test output into structured test cases", () => {
    const stdout = "bun test v1.4.4 (38afee6c8)\nhello from test\n";
    const stderr = [
      "",
      ".scratch.panqe-run-1.ts:",
      "(pass) equals 1 [0.05ms]",
      "(pass) math > adds [0.12ms]",
      "",
      " 2 pass",
      " 0 fail",
      " 2 expect() calls",
      "Ran 2 tests across 1 file. [2.10ms]",
    ].join("\n");

    const parsed = parseTestOutput(stdout, stderr);
    expect(parsed).toBeDefined();
    expect(parsed!.passed).toBe(2);
    expect(parsed!.failed).toBe(0);
    expect(parsed!.total).toBe(2);
    expect(parsed!.duration).toBe("2.10ms");
    expect(parsed!.expectCalls).toBe(2);
    expect(parsed!.consoleOutput).toBe("hello from test");
    expect(parsed!.cases).toEqual([
      { id: "0:equals 1", name: "equals 1", status: "pass", duration: "0.05ms" },
      { id: "1:math > adds", name: "math > adds", status: "pass", duration: "0.12ms" },
    ]);
  });

  test("attaches error snippets to failing tests and handles skip/todo", () => {
    const stdout = "bun test v1.4.4 (38afee6c8)\n";
    const stderr = [
      "",
      "../../../../private/tmp/probe.test.ts:",
      '6 | it("equals 1", () => {',
      "7 |   expect(1).toEqual(2);",
      "                ^",
      "error: expect(received).toEqual(expected)",
      "",
      "Expected: 2",
      "Received: 1",
      "",
      "      at <anonymous> (/private/tmp/probe.test.ts:7:13)",
      "(fail) equals 1 [0.13ms]",
      "(pass) passes",
      "(skip) math > skipped",
      "(todo) math > later",
      "",
      " 1 pass",
      " 1 skip",
      " 1 todo",
      " 1 fail",
      " 2 expect() calls",
      "Ran 4 tests across 1 file. [3.00ms]",
    ].join("\n");

    const parsed = parseTestOutput(stdout, stderr);
    expect(parsed).toBeDefined();
    expect(parsed!.passed).toBe(1);
    expect(parsed!.failed).toBe(1);
    expect(parsed!.skipped).toBe(1);
    expect(parsed!.todo).toBe(1);
    expect(parsed!.total).toBe(4);
    expect(parsed!.consoleOutput).toBeUndefined();
    expect(parsed!.cases[0]).toMatchObject({
      name: "equals 1",
      status: "fail",
      duration: "0.13ms",
    });
    expect(parsed!.cases[0]!.detail).toContain('6 | it("equals 1", () => {');
    expect(parsed!.cases[0]!.detail).toContain("Expected: 2\nReceived: 1");
    expect(parsed!.cases[0]!.detail).not.toContain("probe.test.ts:\n");
    expect(parsed!.cases[1]).toEqual({ id: "1:passes", name: "passes", status: "pass" });
    expect(parsed!.cases[2]).toEqual({
      id: "2:math > skipped",
      name: "math > skipped",
      status: "skip",
    });
    expect(parsed!.cases[3]).toEqual({
      id: "3:math > later",
      name: "math > later",
      status: "todo",
    });
  });

  test("returns undefined for non-test script output", () => {
    expect(parseTestOutput("hello world\n", "")).toBeUndefined();
    expect(parseTestOutput("", "SyntaxError: Unexpected token\n")).toBeUndefined();
  });

  test("aggregates test cases across multiple sequential bun:test blocks", () => {
    const stdout = "bun test v1.4.4 (38afee6c8)\nbun test v1.4.4 (38afee6c8)\n";
    const stderr = [
      ".notes.panqe-run-1.ts:",
      "(pass) block one [0.10ms]",
      "",
      " 1 pass",
      " 0 fail",
      " 1 expect() calls",
      "Ran 1 test across 1 file. [1.00ms]",
      "",
      ".notes.panqe-run-2.ts:",
      "(pass) block two [0.20ms]",
      "",
      " 1 pass",
      " 0 fail",
      " 2 expect() calls",
      "Ran 1 test across 1 file. [1.50ms]",
    ].join("\n");

    const parsed = parseTestOutput(stdout, stderr);
    expect(parsed).toBeDefined();
    expect(parsed!.passed).toBe(2);
    expect(parsed!.total).toBe(2);
    expect(parsed!.expectCalls).toBe(3);
    expect(parsed!.cases.map((c) => c.name)).toEqual(["block one", "block two"]);
  });
});
