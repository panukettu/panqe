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
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    let follow = true;
    const trackScroll = () => {
      follow = Math.abs(rowOverflow(el, position)) <= 1;
    };
    const observer = new ResizeObserver(() => {
      if (follow) el.scrollTop += rowOverflow(el, position);
    });
    el.addEventListener("scroll", trackScroll);
    observer.observe(el);
    observer.observe(el.children[position]);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", trackScroll);
    };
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
