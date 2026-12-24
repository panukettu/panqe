export const checkSketchPanels = `
  editor.key({ key: "s", code: "KeyS", altKey: true });
  const button = name => document.querySelector('.sketch button[aria-label="' + name + '"]');
  await wait(() => button("add layer"));
  const add = button("add layer");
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
