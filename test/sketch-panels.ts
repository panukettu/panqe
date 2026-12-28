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
  const widthLabel = document.querySelector(".sketch-width");
  for (const [percent, width] of [[0, 1], [25, 4], [75, 25], [100, 40], [52.5, 11.5], [50, 10]]) {
    setRange(widthSlider, percent);
    await wait(() => widthLabel.textContent === String(width));
  }
  widthSlider.focus();
  for (const [key, width] of [["ArrowLeft", 9.9], ["ArrowRight", 10], ["ArrowRight", 10.5]]) {
    editor.key({ key, code: key });
    await wait(() => widthLabel.textContent === String(width));
  }
  const fill = document.querySelector('[aria-label="background color"]');
  for (const color of ["#112233", "#334455", "#556677"]) {
    setRange(fill, color);
    await delay(0);
  }
  const paper = () => document.querySelector('.sketch-paper [aria-label="Layer 1"] rect');
  await wait(() => paper()?.getAttribute("fill") === "#556677");
  fill.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(() => !button("undo").disabled);
  button("undo").click();
  await wait(() => !paper());
  if (!button("undo").disabled) throw new Error("One color selection added multiple undo steps");
  const toggle = button("smoothing");
  const level = () => document.querySelector('[aria-label="smoothing level"]');
  toggle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
  await wait(level);
  toggle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true }));
  toggle.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  if (toggle.getAttribute("aria-pressed") !== "false") throw new Error("Hold toggled smoothing");
  const snap = document.querySelector('.smoothing-level input[type="checkbox"]');
  if (!snap || snap.checked) throw new Error("Shape snapping should start off");
  snap.click();
  await wait(() => snap.checked && document.querySelector(".smoothing-picker[data-snap]"));
  if (toggle.getAttribute("aria-pressed") !== "false") throw new Error("Snapping enabled smoothing");
  setRange(level(), 75);
  await wait(() => toggle.getAttribute("aria-pressed") === "true");
  editor.key({ key: "Escape", code: "Escape" });
  await wait(() => !level());
  const canvas = document.querySelector(".sketch-paper svg");
  const bounds = canvas.getBoundingClientRect();
  const sample = (x, y) => ({
    clientX: bounds.x + x, clientY: bounds.y + y, pointerId: 7, isPrimary: true,
    bubbles: true, buttons: 1, pointerType: "mouse",
  });
  const point = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, sample(x, y)));
  // Synthetic pointers have no OS capture.
  canvas.setPointerCapture = () => {};
  point("pointerdown", 50, 50);
  point("pointermove", 95, 55);
  point("pointercancel", 95, 55);
  point("pointerdown", 50, 80);
  const drag = new PointerEvent("pointermove", sample(120, 80));
  Object.defineProperty(drag, "getCoalescedEvents", {value: () => [sample(85, 145)]});
  canvas.dispatchEvent(drag);
  point("pointerup", 120, 80);
  await wait(() => canvas.querySelector("[data-mark]"));
  await delay(50);
  const paths = canvas.querySelectorAll("path");
  if (paths.length !== 1 || paths[0].getBBox().height < 25)
    throw new Error("Cancelled preview leaked or the final stroke lost its intermediate point");
  if (paths[0].getAttribute("stroke-width") !== "10.5") throw new Error("Stroke width rounded");
  button("undo").click();
  await wait(() => !canvas.querySelector("[data-mark]"));
  for (const release of ["pointerup", "pointermove", "lostpointercapture", "freehand"]) {
    if (release === "lostpointercapture") {
      toggle.click();
      await wait(() => toggle.getAttribute("aria-pressed") === "false");
    }
    if (release === "freehand") {
      toggle.focus();
      editor.key({ key: "ArrowDown", code: "ArrowDown" });
      await wait(level);
      setRange(level(), 100);
      await wait(() => toggle.getAttribute("aria-pressed") === "true");
      document.querySelector('.smoothing-level input[type="checkbox"]').click();
      await wait(() => !document.querySelector(".smoothing-picker[data-snap]"));
    }
    point("pointerdown", 150, 100);
    for (let i = 1; i <= 32; i++) {
      const angle = i * Math.PI / 16;
      point("pointermove", Math.round(100 + 50 * Math.cos(angle)), Math.round(100 + 50 * Math.sin(angle)));
    }
    const up = { ...sample(150, 100), buttons: 0 };
    if (release === "pointermove" || release === "lostpointercapture")
      canvas.dispatchEvent(new PointerEvent(release, { ...up, clientX: 0, clientY: 0 }));
    canvas.dispatchEvent(new PointerEvent("pointerup", up));
    if (!editor.getValue().includes("<path ")) throw new Error("Stroke discarded on " + release);
    await wait(() => canvas.querySelector("[data-mark]"));
    const marks = canvas.querySelectorAll("[data-mark] path");
    if (marks.length !== 1 || marks[0].getBBox().width < 30 || marks[0].getBBox().height < 30)
      throw new Error("Closed loop lost on " + release);
    const command = release === "freehand" ? " Q" : " A";
    if (!marks[0].getAttribute("d").includes(command)) throw new Error("Wrong loop path on " + release);
    button("undo").click();
    await wait(() => !canvas.querySelector("path"));
  }
  delete canvas.setPointerCapture;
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
  editor.key({ key: "s", code: "KeyS", metaKey: true });
  await wait(() => document.querySelector(".save-status:not(.dirty):not(.syncing)"));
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
  button("layers").click();
  await wait(() => document.querySelectorAll(".sketch-layers .panel-list button").length === 2);
  editor.setValue(editor.getValue().replace("Layer 1", "Imported"));
  await wait(() => button("Imported"));
  const current = document.querySelector('.sketch-history [aria-current="true"]');
  if (current.title !== "edit") throw new Error("Discarded redo label survived a replacement");
  editor.key({ key: "s", code: "KeyS", metaKey: true });
  await wait(() => document.querySelector(".save-status:not(.dirty):not(.syncing)"));
  button("done").click();
  await wait(() => editor.path().endsWith("/scratch.ts"));
  return true;
`;
