# Sketch connectors

Arrows drawn between shapes attach to them and follow when the shapes move.

## Drawing

1. Press `A` (`sketch.arrow`) or pick the arrow tool.
2. Point at a box, ellipse, triangle or diamond. Its outline lights up when the arrow will attach to it.
3. Drag to another shape, or to empty canvas to leave that end free.

An end attaches inside a shape or up to 14 canvas units outside its outline. The arrow is drawn along the line between the shapes' centers and stops just short of each outline. Hold `Option` while releasing to draw an ordinary arrow.

- Arrows also attach to circles, rectangles and triangles drawn with **Snap to shapes**. Freehand ink, lines and text labels stay unlinked.
- Where shapes are nested, the innermost one is used. A shape around the whole arrow is ignored, so arrows inside a large frame don't attach to the frame.
- Both shapes have to be on the selected layer. Shapes in drawings made before connectors work as they are.

## Editing

| Action                    | Result                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| Move a shape              | Attached arrows follow while dragging and after the drop                                 |
| Move an attached arrow    | Both ends detach, and it moves as an ordinary arrow                                      |
| Erase a shape             | Its arrows stay. That end is freed where it was, and the other end stays attached        |
| Erase an arrow            | The shapes are unchanged                                                                 |
| Undo, redo, history steps | One step per action. A move and its arrows are a single step, and undo restores the link |
| Shapes touch or overlap   | The arrow joins their centers until they separate                                        |

## File format

The SVG stays at `data-panqe="2"`. A connector is an ordinary arrow `<path>` with its current geometry, so other viewers show it correctly. Three optional attributes record the links:

```svg
<path fill="none" stroke="#202737" stroke-width="4" d="M40 40 H140 V100 H40 Z" data-id="1"/>
<path fill="none" stroke="#202737" stroke-width="4" d="M300 40 H400 V100 H300 Z" data-id="2"/>
<path fill="none" stroke="#202737" stroke-width="4" d="M146 70 L294 70 M…" data-from="1" data-to="2"/>
```

- Ids are per layer. A shape only has one while an arrow refers to it.
- Older drawings open unchanged, and drawings without connectors are written exactly as before.
- Panqe 0.12 and earlier open a drawing with connectors as SVG text. Nothing is lost.

## Limits

- An attached end can't be dragged to another shape. Erase the arrow and draw it again.
- Arrows are straight. They don't route around other shapes.
- Labels can't be attached to, and arrows can't link shapes on different layers.

Geometry and linking are in `src/mainview/sketch-connect.ts`, and the format is in `src/shared/sketch-format.ts`.
