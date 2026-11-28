import { strict as assert } from "node:assert";
import { createCloudFiles } from "../src/bun/cloud";
import type { Drive, CloudLocation } from "../src/shared/types";

// No credentials or network calls: insert an external edit between GET and PATCH.
let remote = "original";
let race = false;
let notices = 0;
const location: CloudLocation = {
  provider: "gdrive",
  workingDirectory: "review",
  defaultFilename: "scratch.md",
};
const drive: Drive = {
  open: async () => ({
    id: "fixture",
    mimeType: "text/plain",
    path: "/cloud/gdrive/review/scratch.md",
  }),
  md5: async () => {
    const observed = remote;
    if (race) {
      remote = "unseen edit from another client";
      race = false;
    }
    return observed;
  },
  download: async () => remote,
  upload: async (_id, content) => {
    remote = content;
    return remote;
  },
};
const files = createCloudFiles(drive, () => notices++);
const { doc } = await files.open(location);
race = true;
const saved = await files.save(doc.path, "our edit", false);
assert.equal(saved, true);
assert.equal(remote, "our edit");
assert.equal(notices, 0);
console.log(
  "Reproduced: an unseen remote edit was overwritten between checksum and upload. No conflict was reported.",
);
