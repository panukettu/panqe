import { Fragment, useMemo, type ReactNode } from "react";
import { isSafeUrl, parseMarkdown, type InlineNode, type MarkdownBlock } from "../shared/markdown";

const RUNNABLE_LANGS: Record<string, string> = {
  ts: "ts",
  typescript: "ts",
  mts: "mts",
  tsx: "tsx",
  js: "js",
  javascript: "js",
  mjs: "mjs",
  jsx: "jsx",
};

const renderInlines = (
  nodes: readonly InlineNode[],
  onOpenLink: (url: string) => void,
  keyPrefix = "",
): ReactNode[] =>
  nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "text":
        return <Fragment key={key}>{node.text}</Fragment>;
      case "code":
        return (
          <code key={key} className="md-inline-code">
            {node.text}
          </code>
        );
      case "placeholder":
        return (
          <span key={key} className="cm-placeholder-token md-placeholder">
            {node.text}
          </span>
        );
      case "strong":
        return <strong key={key}>{renderInlines(node.children, onOpenLink, key)}</strong>;
      case "em":
        return <em key={key}>{renderInlines(node.children, onOpenLink, key)}</em>;
      case "del":
        return <del key={key}>{renderInlines(node.children, onOpenLink, key)}</del>;
      case "break":
        return <br key={key} />;
      case "link":
        return isSafeUrl(node.href) ? (
          <a
            key={key}
            href={node.href}
            title={node.href}
            onClick={(e) => {
              e.preventDefault();
              if (/^https?:\/\//i.test(node.href)) onOpenLink(node.href);
            }}
          >
            {renderInlines(node.children, onOpenLink, key)}
          </a>
        ) : (
          <span key={key}>{renderInlines(node.children, onOpenLink, key)}</span>
        );
      case "image":
        return isSafeUrl(node.src) ? (
          <img key={key} src={node.src} alt={node.alt} className="md-image" />
        ) : (
          <span key={key} className="md-muted">
            [image: {node.alt || node.src}]
          </span>
        );
    }
  });

const renderBlocks = (
  blocks: readonly MarkdownBlock[],
  onOpenLink: (url: string) => void,
  onRunCode?: (code: string, ext: string, lang: string) => void,
  keyPrefix = "b",
): ReactNode[] =>
  blocks.map((block, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (block.type) {
      case "heading": {
        const Tag = `h${block.level}` as const;
        return <Tag key={key}>{renderInlines(block.children, onOpenLink, key)}</Tag>;
      }
      case "paragraph":
        return <p key={key}>{renderInlines(block.children, onOpenLink, key)}</p>;
      case "hr":
        return <hr key={key} />;
      case "mdx":
        return (
          <div key={key} className="md-code-wrap md-mdx-meta">
            <div className="md-code-header">
              <span className="md-code-lang">mdx</span>
            </div>
            <pre>
              <code>{block.code}</code>
            </pre>
          </div>
        );
      case "code": {
        const lowerLang = block.lang.toLowerCase();
        const runnableExt = RUNNABLE_LANGS[lowerLang];
        return (
          <div key={key} className="md-code-wrap">
            {(block.lang || (runnableExt && onRunCode)) && (
              <div className="md-code-header">
                <span className="md-code-lang">{block.lang || "code"}</span>
                {runnableExt && onRunCode && (
                  <button
                    type="button"
                    className="md-run-button"
                    title={`run ${block.lang} block`}
                    onClick={() => onRunCode(block.code, runnableExt, lowerLang)}
                  >
                    ▶ run
                  </button>
                )}
              </div>
            )}
            <pre>
              <code>{block.code}</code>
            </pre>
          </div>
        );
      }
      case "blockquote":
        return (
          <blockquote key={key}>
            {renderBlocks(block.blocks, onOpenLink, onRunCode, key)}
          </blockquote>
        );
      case "list": {
        const ListTag = block.ordered ? "ol" : "ul";
        return (
          <ListTag key={key} start={block.ordered && block.start !== 1 ? block.start : undefined}>
            {block.items.map((item, idx) => (
              <li
                key={`${key}-li-${idx}`}
                className={item.checked !== undefined ? "md-task-item" : undefined}
              >
                {item.checked !== undefined && (
                  <input
                    type="checkbox"
                    checked={item.checked}
                    readOnly
                    tabIndex={-1}
                    className="md-checkbox"
                  />
                )}
                <span>{renderInlines(item.children, onOpenLink, `${key}-li-${idx}`)}</span>
                {item.subBlocks &&
                  renderBlocks(item.subBlocks, onOpenLink, onRunCode, `${key}-li-${idx}-sub`)}
              </li>
            ))}
          </ListTag>
        );
      }
      case "table":
        return (
          <div key={key} className="md-table-wrap">
            <table>
              <thead>
                <tr>
                  {block.headers.map((cell, ci) => (
                    <th key={`${key}-th-${ci}`} style={{ textAlign: block.aligns[ci] }}>
                      {renderInlines(cell, onOpenLink, `${key}-th-${ci}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, ri) => (
                  <tr key={`${key}-tr-${ri}`}>
                    {row.map((cell, ci) => (
                      <td key={`${key}-td-${ri}-${ci}`} style={{ textAlign: block.aligns[ci] }}>
                        {renderInlines(cell, onOpenLink, `${key}-td-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });

type MarkdownPreviewProps = {
  filename: string;
  content: string;
  isMdx: boolean;
  full: boolean;
  closeShortcut?: string;
  onToggleFull: () => void;
  onClose: () => void;
  onOpenLink: (url: string) => void;
  onRunCode?: (code: string, ext: string, lang: string) => void;
};

export function MarkdownPreview({
  filename,
  content,
  isMdx,
  full,
  closeShortcut,
  onToggleFull,
  onClose,
  onOpenLink,
  onRunCode,
}: MarkdownPreviewProps) {
  const blocks = useMemo(() => parseMarkdown(content, isMdx), [content, isMdx]);

  return (
    <aside
      className={full ? "preview preview-full" : "preview"}
      aria-label={`Markdown preview of ${filename}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="preview-header">
        <span className="preview-title">
          preview · {filename}
          {isMdx && <span className="preview-badge">mdx</span>}
        </span>
        <button
          type="button"
          className="output-button"
          title={full ? "switch to split editor + preview" : "expand preview to full width"}
          onClick={onToggleFull}
        >
          {full ? "split" : "full"}
        </button>
        <button
          type="button"
          className="output-button"
          aria-label="close preview"
          title={closeShortcut ? `close preview (${closeShortcut})` : "close preview"}
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <article className="preview-body">
        {blocks.length > 0 ? (
          renderBlocks(blocks, onOpenLink, onRunCode)
        ) : (
          <p className="md-muted">(empty document)</p>
        )}
      </article>
    </aside>
  );
}
