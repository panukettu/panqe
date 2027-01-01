import { memo } from "react";
import {
  labelFont,
  labelSize,
  transform,
  viewBox,
  type Layer,
  type Mark,
  type Size,
} from "../shared/sketch-format";

export function Shape({ mark }: { mark: Mark }) {
  if ("d" in mark) {
    if (mark.width === undefined) return <path fill={mark.color} d={mark.d} />;
    return <path fill="none" stroke={mark.color} strokeWidth={mark.width} d={mark.d} />;
  }
  if ("href" in mark) return <image {...mark} />;
  return (
    <text fill={mark.color} x={mark.x} y={mark.y}>
      {mark.text}
    </text>
  );
}

type DrawingProps = Pick<Layer, "marks"> & {
  thumbnail?: boolean;
  hitArea?: boolean;
  editing?: number;
};
type MarkProps = { mark: Mark; index?: number; hidden: boolean; hitArea?: boolean };
const DrawnMark = memo(function DrawnMark({ mark, index, hidden, hitArea }: MarkProps) {
  return (
    <g
      visibility={hidden ? "hidden" : undefined}
      data-mark={index}
      transform={"d" in mark ? transform(mark) : undefined}
    >
      <Shape mark={mark} />
      {hitArea && "d" in mark && (
        <path fill="none" d={mark.d} stroke="transparent" strokeWidth="16" />
      )}
    </g>
  );
});
export const Drawing = memo(function Drawing({ marks, thumbnail, editing, hitArea }: DrawingProps) {
  return marks.map((mark, i) => (
    <DrawnMark
      key={i}
      mark={mark}
      index={thumbnail ? undefined : i}
      hidden={i === editing}
      hitArea={hitArea}
    />
  ));
});

type ThumbnailProps = { layer: Layer; size: Size };
export function Thumbnail({ layer, size }: ThumbnailProps) {
  return (
    <svg
      className="layer-preview"
      aria-hidden="true"
      viewBox={viewBox(size)}
      fontFamily={labelFont}
      fontSize={labelSize}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ background: layer.background }}
    >
      <Drawing marks={layer.marks} thumbnail />
    </svg>
  );
}
