import { expect, test } from "bun:test";
import { createCloseGuard } from "../src/bun/close-guard";

test("native close is vetoed until preparation succeeds, with one request at a time", async () => {
  const gate = Promise.withResolvers<boolean>();
  let prompts = 0,
    closed = 0;
  const guard = createCloseGuard({
    prepare: () => {
      prompts++;
      return gate.promise;
    },
    close: () => {
      closed++;
    },
    onError: () => {},
  });
  expect(guard.request()).toBe(false);
  expect(guard.request()).toBe(false);
  await Promise.resolve();
  expect(prompts).toBe(1);
  expect(closed).toBe(0);
  gate.resolve(true);
  await guard.settled();
  expect(closed).toBe(1);
  expect(guard.request()).toBe(true);
});

test("cancel, failed saves, and failed RPCs keep the window open and permit retry", async () => {
  let attempt = 0,
    closed = 0;
  const errors: unknown[] = [];
  const guard = createCloseGuard({
    prepare: async () => {
      attempt++;
      if (attempt === 2) throw new Error("RPC unavailable");
      return attempt === 3;
    },
    close: () => {
      closed++;
    },
    onError: (error) => errors.push(error),
  });
  guard.request();
  await guard.settled();
  expect(closed).toBe(0);
  guard.request();
  await guard.settled();
  expect(closed).toBe(0);
  expect(errors).toHaveLength(1);
  guard.request();
  await guard.settled();
  expect(closed).toBe(1);
});

test("approve allows synchronous quit (for auto-updater) and reset re-arms the guard", async () => {
  let prompts = 0;
  const guard = createCloseGuard({
    prepare: async () => {
      prompts++;
      return false;
    },
    close: () => {},
    onError: () => {},
  });
  guard.approve();
  expect(guard.request()).toBe(true);
  expect(prompts).toBe(0);
  guard.reset();
  expect(guard.request()).toBe(false);
  await guard.settled();
  expect(prompts).toBe(1);
});
