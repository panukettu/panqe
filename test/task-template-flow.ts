/** Runs in the app's page (benchmark/check-native.ts), starting and ending on the scratch file. */
export const checkTemplates = `
  const labelled = name => document.querySelector('[aria-label="' + name + '"]');
  const click = async name => { await wait(() => labelled(name)); labelled(name).click(); };
  const type = async (find, value) => {
    await wait(find);
    const input = find();
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await delay(50);
    return input;
  };
  const dialog = () => document.querySelector(".palette-input");
  const submit = input => input.closest("form").requestSubmit();
  document.activeElement.blur();
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "b", code: "KeyB", altKey: true, bubbles: true, cancelable: true }));
  await wait(() => document.querySelector(".task-sidebar"));
  await wait(() => dialog() || labelled("new task list"));
  if (dialog()) {
    dialog().focus();
    editor.key({ key: "Escape", code: "Escape" });
    await wait(() => !dialog());
  }
  submit(await type(() => labelled("new task list"), "flow"));
  await wait(() => labelled("collapse list flow"));
  submit(await type(() => labelled("new task in flow"), "first"));
  await wait(() => labelled("actions for first"));
  [...document.querySelectorAll(".task-check-label")].find(el => el.textContent.includes("first")).click();
  await wait(() => editor.path().endsWith("/tasks/flow/first/first.md"));
  // Left unsaved: saving the template has to write it first.
  editor.setValue("# first\\n\\n- [x] build\\n- [ ] ship\\n");
  await click("actions for first");
  await click("save first as a template");
  await type(dialog, "release");
  editor.key({ key: "Enter", code: "Enter" });
  await wait(() => !dialog() && document.body.textContent.includes('saved template "release"'));
  if (!editor.getValue().includes("[x] build")) throw new Error("Saving changed the task");
  await click("add task to flow");
  await click("new task in flow from a template");
  await wait(() => document.querySelector(".palette-item"));
  await type(dialog, "rel");
  editor.key({ key: "Enter", code: "Enter" });
  await wait(() => dialog()?.placeholder.includes('from "release"'));
  await type(dialog, "first");
  if (!document.querySelector(".palette-error")) throw new Error("A taken name was accepted");
  await type(dialog, "second");
  editor.key({ key: "Enter", code: "Enter" });
  await wait(() => editor.path().endsWith("/tasks/flow/second/second.md"));
  if (editor.getValue() !== "# second\\n\\n- [ ] build\\n- [ ] ship\\n")
    throw new Error("Unexpected copy: " + editor.getValue());
  await wait(() => labelled("mark second done"));
  await click("back to scratch file");
  await wait(() => editor.path().endsWith("/scratch.ts"));
  await click("hide sidebar");
  return true;
`;
