/** Runs in the app's page (benchmark/check-native.ts), starting and ending on the scratch file. */
export const checkConnectors = `
  editor.key({ key: "s", code: "KeyS", altKey: true });
  const button = name => document.querySelector('.sketch button[aria-label="' + name + '"]');
  await wait(() => button("add layer"));
  const before = editor.getValue();
  button("add layer").click();
  const canvas = () => document.querySelector(".sketch-paper svg");
  const marks = () => [...canvas().querySelectorAll("[data-mark]")];
  await wait(() => !marks().length);
  const base = marks().length;
  const tool = async (key) => {
    editor.key({ key, code: "Key" + key.toUpperCase() });
    await delay(30);
  };
  const point = async (type, x, y, target = canvas(), init = {}) => {
    const box = canvas().getBoundingClientRect();
    // Synthetic pointers have no OS capture; a move captures on the mark's group.
    (target.closest("[data-mark]") ?? target).setPointerCapture = () => {};
    target.dispatchEvent(new PointerEvent(type, {
      clientX: box.x + x, clientY: box.y + y, pointerId: 9, isPrimary: true, bubbles: true,
      buttons: type === "pointerup" ? 0 : 1, pointerType: "mouse", ...init,
    }));
    await delay(20);
  };
  const drag = async (a, b, target, init) => {
    await point("pointerdown", ...a, target, init);
    await point("pointermove", ...b, target, init);
    await point("pointerup", ...b, target, init);
  };
  const arrow = () => marks()[2].querySelector("path").getAttribute("d");
  await tool("r");
  await drag([40, 40], [100, 100]);
  await drag([240, 40], [300, 100]);
  await tool("a");
  await point("pointermove", 60, 60, canvas(), { buttons: 0 });
  if (canvas().querySelectorAll(".sketch-target").length !== 1) throw new Error("No hover target");
  await point("pointerdown", 60, 60);
  await point("pointermove", 260, 80);
  if (canvas().querySelectorAll(".sketch-target").length !== 2) throw new Error("No drag targets");
  await point("pointerup", 260, 80);
  await wait(() => marks().length === base + 3);
  if (canvas().querySelector(".sketch-target")) throw new Error("Target highlight stayed");
  if (!/data-from="1" data-to="2"/.test(editor.getValue())) throw new Error("Arrow not attached");
  const attached = editor.getValue();
  const start = arrow();
  await tool("v");
  const second = marks()[1];
  await point("pointerdown", 240, 70, second.querySelector("path"));
  await point("pointermove", 240, 200, second.querySelector("path"));
  const live = arrow();
  if (live === start || editor.getValue() !== attached) throw new Error("Arrow didn't follow live");
  await point("pointercancel", 240, 200, second.querySelector("path"));
  if (arrow() !== start) throw new Error("Cancelled move kept the preview");
  await drag([240, 70], [240, 200], marks()[1].querySelector("path"));
  await wait(() => editor.getValue() !== attached);
  if (arrow() !== live) throw new Error("Saved arrow differs from its preview");
  const moved = editor.getValue();
  button("undo").click();
  await wait(() => editor.getValue() === attached && arrow() === start);
  button("redo").click();
  await wait(() => editor.getValue() === moved && arrow() === live);
  await tool("e");
  await point("pointerdown", 40, 70, marks()[0].querySelector("path"));
  await wait(() => marks().length === base + 2);
  if (/data-from=/.test(editor.getValue()) || !/data-to="2"/.test(editor.getValue()))
    throw new Error("Erasing one shape should free only that end");
  button("undo").click();
  await wait(() => editor.getValue() === moved);
  await tool("a");
  await drag([60, 60], [260, 220], canvas(), { altKey: true });
  await wait(() => marks().length === base + 4);
  if (editor.getValue().match(/data-from=/g).length !== 1) throw new Error("Option still attached");
  document.querySelector(".sketch-history .panel-list button").click();
  await wait(() => button("undo").disabled);
  editor.setValue(before);
  editor.key({ key: "s", code: "KeyS", metaKey: true });
  await wait(() => document.querySelector(".save-status:not(.dirty):not(.syncing)"));
  button("done").click();
  await wait(() => editor.path().endsWith("/scratch.ts"));
  return true;
`;
