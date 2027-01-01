import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskSidebar } from "../src/mainview/task-sidebar";
import { parseTaskTree } from "../src/shared/tasks";

const noop = () => {};
const defaults = {
  expansion: {
    lists: new Set(["work"]),
    tasks: new Set(["work/review"]),
    files: new Set<string>(),
  },
  onExpansion: noop,
  files: [],
  dirtyFileNames: new Set<string>(),
  dirtyRelPaths: new Set<string>(),
  onSelectTab: noop,
  onSelectList: noop,
  onCreateList: noop,
  onOpenTaskSwitcher: noop,
  onToggleTaskDone: noop,
  onToggleSubtask: noop,
  onOpenSubtask: noop,
  onQuickAddSubtask: noop,
  onOpenRelPath: noop,
  onQuickAddTask: noop,
  onDeleteTask: noop,
  onSaveTemplate: noop,
  onUseTemplate: noop,
  onNewTaskFile: noop,
  onNewListFile: noop,
  onDeleteFile: noop,
  onExitTask: noop,
  onOpenFile: noop,
  onCreateFile: noop,
  onRequestRename: noop,
  onResize: noop,
  onClose: noop,
};

test("shows every list and its progress, with only the selected list and active task expanded initially", () => {
  const lists = parseTaskTree(
    ["tasks/work/review/review.md", "tasks/work/plan/plan.md", "tasks/home/review/review.md"],
    ["inbox"],
    [],
    new Map([["home", new Map([["review", true]])]]),
  );
  for (const list of lists) {
    for (const task of list.tasks) {
      task.subtasks = [{ text: "detail for " + task.mainFile, line: 1, indent: 0, done: false }];
    }
  }
  const work = lists.find((list) => list.name === "work");
  const task = work?.tasks.find((item) => item.name === "review");
  const html = renderToStaticMarkup(
    <TaskSidebar
      {...defaults}
      tab="tasks"
      workspace="local"
      lists={lists}
      list={work}
      activeTask={task}
      activeRelPath={task?.mainFile}
    />,
  );
  expect(html).toContain("expand list home");
  expect(html).toContain("expand list inbox");
  expect(html).toContain("collapse list work");
  expect(html).toContain("1 of 3 tasks done across all lists");
  expect(html).toContain("1 of 1 tasks done");
  expect(html).toContain("0 of 2 tasks done");
  expect(html).toContain("detail for tasks/work/review/review.md");
  expect(html).not.toContain("detail for tasks/work/plan/plan.md");
  expect(html).not.toContain("detail for tasks/home/review/review.md");
});

test("empty sidebar offers a daily list and a named list once loaded", () => {
  const html = renderToStaticMarkup(
    <TaskSidebar {...defaults} tab="tasks" workspace="local" lists={[]} />,
  );
  expect(html).toContain("start today");
  expect(html).toContain('aria-label="new task list"');
});

test("files tab lists requests under their own .http file", () => {
  const html = renderToStaticMarkup(
    <TaskSidebar
      {...defaults}
      tab="files"
      workspace="local"
      lists={[]}
      activeFileName="notes.md"
      files={["users.http", "empty.http", "notes.md", "snips.json"]}
      httpRequests={(name) =>
        name === "users.http"
          ? [
              { id: "user", method: "GET", url: "/user" },
              { id: "register", method: "POST", url: "/register" },
            ]
          : name === "empty.http"
            ? []
            : undefined
      }
    />,
  );
  const [users, empty, notes, snips] = html.split("<li>").slice(1);
  expect(html).not.toContain("rename current");
  expect(html).toContain('role="menuitem">Rename</button>');
  expect(users).toContain('aria-haspopup="menu"');
  expect(notes).toContain('aria-haspopup="menu"');
  expect(snips).not.toContain('aria-haspopup="menu"');
  expect(users).toContain("users.http");
  expect(users).toContain("<strong>GET</strong> /user");
  expect(users).toContain('aria-label="users.http"');
  const described = /aria-describedby="([^"]+)"/.exec(users!)?.[1];
  expect(users).toContain(`id="${described}"`);
  expect(users).toContain("<strong>POST</strong> /register");
  expect(empty).not.toContain("explorer-requests");
  expect(notes).not.toContain("explorer-requests");
});

test("sketch tab lists only drawings with a named sketch creator", () => {
  const html = renderToStaticMarkup(
    <TaskSidebar
      {...defaults}
      tab="sketch"
      workspace="local"
      lists={[]}
      files={["map.sketch.svg", "icon.svg", "notes.md"]}
      activeFileName="map.sketch.svg"
      sketchShortcut="⌥S"
    />,
  );
  expect(html).toContain('title="sketch (⌥S)"');
  expect(html).toContain('aria-label="new sketch name"');
  expect(html).toContain("map.sketch.svg");
  expect(html).not.toContain("rename current");
  expect(html).toContain('aria-haspopup="menu"');
  expect(html).toContain('role="menuitem">Rename</button>');
  expect(html).not.toContain("icon.svg");
  expect(html).not.toContain("notes.md");
});
