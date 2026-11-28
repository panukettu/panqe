import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseProviders, providersPath, readProviders } from "../src/bun/providers";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "panqe-providers-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("providersPath", () => {
  const data = "/data/dev.pk.panqe/stable";
  const none = () => false;

  test("prefers PANQE_HOME, then XDG/~/.config/panqe, then userData fallback", () => {
    expect(providersPath({ PANQE_HOME: "~/cfg" }, "/h", data, none)).toBe("/h/cfg/providers.json");
    expect(providersPath({}, "/h", data, none)).toBe("/h/.config/panqe/providers.json");
    expect(providersPath({ XDG_CONFIG_HOME: "/x" }, "/h", data, none)).toBe(
      "/x/panqe/providers.json",
    );
    const onlyFallback = (p: string) => p === `${data}/providers.json`;
    expect(providersPath({}, "/h", data, onlyFallback)).toBe(`${data}/providers.json`);
    const both = (p: string) =>
      p === "/h/.config/panqe/providers.json" || p === `${data}/providers.json`;
    expect(providersPath({}, "/h", data, both)).toBe("/h/.config/panqe/providers.json");
  });
});

describe("parseProviders", () => {
  test("parses empty text, flat gdrive, installed gdrive, and r2 with optional endpoint", () => {
    expect(parseProviders(" \n ")).toEqual({});
    expect(
      parseProviders(
        JSON.stringify({
          $schema:
            "https://raw.githubusercontent.com/panukettu/panqe/main/schemas/providers.schema.json",
          gdrive: { client_id: " cid ", client_secret: " sec " },
          r2: {
            account_id: "acc",
            bucket: "bkt",
            access_key_id: "ak",
            secret_access_key: "sk",
            endpoint: "https://custom.r2.example",
          },
        }),
      ),
    ).toEqual({
      gdrive: { id: "cid", secret: "sec" },
      r2: {
        accountId: "acc",
        bucket: "bkt",
        accessKeyId: "ak",
        secretAccessKey: "sk",
        endpoint: "https://custom.r2.example",
      },
    });

    expect(
      parseProviders(
        JSON.stringify({ gdrive: { installed: { client_id: "a", client_secret: "b" } } }),
      ),
    ).toEqual({ gdrive: { id: "a", secret: "b" } });
  });

  test("rejects invalid JSON or incomplete credentials", () => {
    expect(() => parseProviders("{bad")).toThrow("not valid JSON");
    expect(() => parseProviders("[]")).toThrow("JSON object");
    expect(() => parseProviders('{"gdrive": {"client_id": "only"}}')).toThrow(
      "gdrive requires both client_id and client_secret",
    );
    expect(() => parseProviders('{"r2": {"account_id": "only"}}')).toThrow(
      "r2 requires account_id, bucket, access_key_id, and secret_access_key",
    );
  });
});

describe("readProviders", () => {
  test("returns empty for missing file and error for malformed file", async () => {
    expect(await readProviders(join(dir, "missing.json"))).toEqual({ providers: {} });
    const file = join(dir, "providers.json");
    await Bun.write(
      file,
      '{"r2": {"account_id": "a", "bucket": "b", "access_key_id": "k", "secret_access_key": "s"}}',
    );
    expect(await readProviders(file)).toEqual({
      providers: { r2: { accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s" } },
    });
    await Bun.write(file, "{bad");
    const broken = await readProviders(file);
    expect(broken.providers).toEqual({});
    expect(broken.error).toContain("providers.json: not valid JSON");
  });
});
