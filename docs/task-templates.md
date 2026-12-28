# Task templates

Save a task folder and reuse it: notes, sub-tasks, scripts, sketches and subfolders.

## Using templates

- **Save:** open a task's **…** menu and choose **save as template**, or run `tasks: save task as template` from the command palette. The task's unsaved edits are saved first. The task itself isn't changed.
- **Create a task:** click **+** beside a list and choose **from template…**, or run `tasks: create task from template`. Pick a template, then name the task.
- **Delete:** highlight a template in the picker with the search empty and press `Cmd+Backspace`.

To change a template, edit its files on disk, or delete it and save it again.

## What is copied

Templates are ordinary folders beside `tasks/` in the same workspace:

```
<workspace>/task-templates/release/release.md
<workspace>/task-templates/release/publish.sh
<workspace>/task-templates/release/flow.sketch.svg
```

- Every checked `- [x]` in `.md` and `.mdx` files is unchecked, both when saving and when creating. Fenced code is left alone.
- `<task>.md` is renamed to match the new name. Its title is too when the first line is exactly `# <old name>`. Other text, including links to the old file name, stays as it is.
- The new task gets an unchecked box in `<list>.md`, even if a checked one was left from an earlier task of that name.
- Locally, other files are copied byte for byte, and scripts stay executable.
- Dot-files such as `.env`, symlinks and empty folders are skipped.

## Existing names

Nothing is written over. If the task or template name is taken, the action stops with an error. If a copy fails partway, the partial folder is removed. If it can't be removed, the error says where it is.

## Cloud workspaces

Cloudflare R2 and Google Drive work the same way. Each workspace has its own templates: a local template isn't offered in R2.

- Cloud copies support text files, including sketches and images pasted as SVG by Panqe. Binary attachments can prevent the copy.
- Google Docs, Sheets and other Google-native files are skipped.
- Names are checked before copying, ignoring case. Cloud storage has no way to reserve a folder, so another device creating the same name at the same moment can still collide. A file found with other content is reported, not replaced.

The copying is in `src/bun/task-templates.ts`, the text changes in `src/shared/task-templates.ts`, and the picker in `src/mainview/task-templates.tsx`.
