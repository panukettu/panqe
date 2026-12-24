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

function rowOverflow(list: HTMLElement, position: number) {
  const row = list.children[position].getBoundingClientRect();
  const box = list.getBoundingClientRect();
  if (row.top < box.top) return row.top - box.top;
  return Math.max(0, row.bottom - box.bottom);
}

function usePanelScroll(position: number, count: Props["count"], expanded: boolean) {
  const list = useRef<HTMLDivElement>(null);
  const observer = useRef<ResizeObserver>(null);
  const selection = useRef({ position, follow: true });
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const trackScroll = () => {
      selection.current.follow = Math.abs(rowOverflow(el, selection.current.position)) <= 1;
    };
    observer.current = new ResizeObserver(() => {
      const current = selection.current;
      if (current.follow) el.scrollTop += rowOverflow(el, current.position);
    });
    el.addEventListener("scroll", trackScroll);
    observer.current.observe(el);
    return () => {
      observer.current?.disconnect();
      observer.current = null;
      el.removeEventListener("scroll", trackScroll);
    };
  }, [expanded]);
  useLayoutEffect(() => {
    const row = list.current?.children[position];
    if (!row) return;
    selection.current = { position, follow: true };
    observer.current?.observe(row);
    return () => observer.current?.unobserve(row);
  }, [position, count, expanded]);
  return list;
}

export function SketchPanel({ name, count, position, actions, children, footer }: Props) {
  const [expanded, setExpanded] = useState(true);
  const list = usePanelScroll(position, count, expanded);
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
        {(expanded || name === "history") && actions}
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
