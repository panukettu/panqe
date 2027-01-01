import type { ButtonHTMLAttributes } from "react";
import { formatShortcutDisplay } from "../shared/shortcut";

const paths = {
  pen: "M4 16 16 4q2-2 4 0t0 4L8 20l-5 1z M14 6l4 4",
  brush: "M9 14C11 9 18 2 21 3s-4 10-10 13 M11 16C11 22 5 21 2 20c4-1 1-6 7-6Z",
  smoothing: "M3 17C8 17 10 7 15 7h6 M3 14v6 M21 4v6",
  highlighter: "M3 19h6l2-2-4-4-4 4z M7 13l1-3 8-8 6 6-8 8-3 1 M8 10l6 6 M2 22h12",
  box: "M4 4h16v16H4z",
  ellipse: "M3 12a9 8 0 1 0 18 0 9 8 0 1 0-18 0",
  triangle: "M12 3 22 20H2z",
  diamond: "M12 2 22 12 12 22 2 12z",
  line: "M4 20 20 4",
  arrow: "M4 20 20 4 M7 4h13v13",
  text: "M4 7V4h16v3 M12 4v16 M8 20h8",
  move: "M3 12h18 M12 3v18 M6 9l-3 3 3 3 M18 9l3 3-3 3 M9 6l3-3 3 3 M9 18l3 3 3-3",
  eraser: "M9 20 3 14 14 3l7 7-10 10H9 M7 10l7 7 M10 20h11",
  grid: "M5 3v18 M12 3v18 M19 3v18 M3 5h18 M3 12h18 M3 19h18",
  undo: "M9 5 3 11l6 6 M3 11h11q7 0 7 8",
  redo: "M15 5l6 6-6 6 M21 11H10q-7 0-7 8",
  clear: "M9 3H3v6 M15 3h6v6 M3 15v6h6 M15 21h6v-6 M9 9l6 6m0-6-6 6",
  done: "M4 12l5 5L20 6",
  add: "M12 4v16 M4 12h16",
  raise: "M5 15l7-7 7 7",
  lower: "M5 9l7 7 7-7",
  hide: "M2 12Q12 -3 22 12 12 27 2 12Z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  show: "M3 3l18 18 M6 7Q4 8 2 12q6 9 14 6 M10 5q7-1 12 7l-3 4 M10 10a3 3 0 0 0 4 4",
  unlock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0 M12 14v3",
  rename: "M8 3h8 M12 3v18 M8 21h8 M8 7H3v10h5 M16 7h5v10h-5",
  delete: "M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7",
  history: "M3 5v6h6 M3 11a9 9 0 1 1 2 7 M12 7v5l3 2",
  layers: "M2 7 12 2 22 7 12 12Z M2 12 12 17 22 12 M2 17 12 22 22 17",
  theme: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0 M12 3v18 M15 5v14 M18 7v10",
  transparent: "M4 4h16v16H4z M4 20 20 4",
};

type IconName = keyof typeof paths;
export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

type IconProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName;
  label?: string;
  shortcut?: string;
};

export function IconButton({ icon, label = icon, shortcut, title = label, ...props }: IconProps) {
  const hint = shortcut ? `${title} (${formatShortcutDisplay(shortcut)})` : title;
  return (
    <button type="button" aria-label={label} title={hint} {...props}>
      <Icon name={icon} />
    </button>
  );
}
