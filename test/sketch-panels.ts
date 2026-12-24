export const checkSketchPanels = `
  editor.key({ key: "s", code: "KeyS", altKey: true });
  const button = name => document.querySelector('.sketch button[aria-label="' + name + '"]');
  await wait(() => button("add layer"));
  const add = button("add layer");
  const widthSlider = document.querySelector('[aria-label="stroke width"]');
  const setRange = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  for (const [percent, width] of [[0, 1], [25, 4], [50, 10], [75, 25], [100, 40]]) {
    setRange(widthSlider, percent);
    await wait(() => document.querySelector(".sketch-width").textContent === String(width));
  }
  const toggle = button("smoothing");
  const level = () => document.querySelector('[aria-label="smoothing level"]');
  toggle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
  await wait(level);
  toggle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true }));
  toggle.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  if (toggle.getAttribute("aria-pressed") !== "false") throw new Error("Hold toggled smoothing");
  setRange(level(), 75);
  await wait(() => toggle.getAttribute("aria-pressed") === "true");
  editor.key({ key: "Escape", code: "Escape" });
  await wait(() => !level());
  toggle.click();
  await wait(() => toggle.getAttribute("aria-pressed") === "false");
  const panel = document.querySelector(".sketch-panels");
  const log = document.querySelector(".sketch-history .panel-list");
  const layers = document.querySelector(".sketch-layers .panel-list");
  const box = add.getBoundingClientRect();
  if (!add.contains(document.elementFromPoint(box.left + box.width / 2, box.top + 4)))
    throw new Error("Add layer is covered");
  const capacity = list => list.clientHeight / list.firstElementChild.offsetHeight;
  if (capacity(layers) !== 6 || capacity(log) !== 5) throw new Error("Unexpected panel size");
  const width = panel.offsetWidth;
  for (let i = 0; i < 7; i++) {
    add.click();
    await wait(() => layers.children.length === i + 3);
  }
  await wait(() => log.scrollTop > 0);
  const sketch = document.querySelector(".sketch");
  sketch.style.height = "260px";
  await wait(() => panel.scrollHeight > panel.clientHeight);
  add.click();
  await wait(() => layers.children.length === 10);
  await wait(() => log.scrollTop + log.clientHeight >= log.scrollHeight - 1);
  if (panel.scrollTop !== 0) throw new Error("History scrolled the entire panel");
  log.scrollTop = 0;
  await delay(50);
  button("layers").click();
  await wait(() => !button("add layer"));
  await delay(50);
  if (panel.offsetWidth !== width || log.scrollTop !== 0) throw new Error("History shifted");
  sketch.style.removeProperty("height");
  button("history").click();
  await wait(() => !log.isConnected);
  button("undo").click();
  await wait(() => !button("redo").disabled);
  button("redo").click();
  await wait(() => button("redo").disabled);
  button("history").click();
  await wait(() => document.querySelector(".sketch-history .panel-list"));
  document.querySelector(".sketch-history .panel-list button").click();
  await wait(() => button("undo").disabled);
  button("done").click();
  await wait(() => editor.path().endsWith("/scratch.ts"));
  return true;
`;
