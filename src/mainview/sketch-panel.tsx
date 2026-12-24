import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./sketch-icons";

type Props = {
  name: "history" | "layers";
  count: string | number;
  position: number;
  actions: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
};

export function SketchPanel({ name, count, position, actions, children, footer }: Props) {
  const [expanded, setExpanded] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      el.children[position]?.scrollIntoView({ block: "nearest" }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [position, count, expanded]);
  return (
    <section className={`sketch-${name}`} aria-label={name}>
      <header>
        <button
          aria-label={name}
          title={`${expanded ? "collapse" : "expand"} ${name}`}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon name={name} />
          {expanded && <span>{count}</span>}
        </button>
        {expanded && actions}
      </header>
      {expanded && (
        <>
          <div className="panel-list" ref={list}>
            {children}
          </div>
          {footer}
        </>
      )}
    </section>
  );
}
