"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  PANEL_META,
  closePanel,
  collectPanelIds,
  dockPanel,
  dropPreviewRect,
  findLeaf,
  hitDropTarget,
  layoutRects,
  listSplitters,
  resizeCorner,
  resizeSplit,
  togglePanelCollapse,
} from "@/lib/workspace-layout.js";

type Rect = { x: number; y: number; w: number; h: number };
type Tree = { type: string; id: string; panelId?: string; dir?: string; ratio?: number; collapsed?: boolean; first?: Tree; second?: Tree };
type DropTarget = { kind: "panel" | "viewport"; panelId?: string; edge: string } | null;

type TilingWorkspaceProps = {
  tree: Tree;
  onTreeChange: (tree: Tree) => void;
  renderPanel: (panelId: string) => ReactNode;
  onAddPanelRequest?: () => void;
};

export function TilingWorkspace({ tree, onTreeChange, renderPanel, onAddPanelRequest }: TilingWorkspaceProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef(tree);
  const boundsRef = useRef<Rect>({ x: 0, y: 0, w: 1200, h: 800 });
  const [bounds, setBounds] = useState<Rect>({ x: 0, y: 0, w: 1200, h: 800 });
  const [drop, setDrop] = useState<DropTarget>(null);

  useEffect(() => {
    treeRef.current = tree;
  }, [tree]);

  useEffect(() => {
    boundsRef.current = bounds;
  }, [bounds]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = () => {
      const rect = host.getBoundingClientRect();
      const next = { x: 0, y: 0, w: Math.max(1, rect.width), h: Math.max(1, rect.height) };
      boundsRef.current = next;
      setBounds(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const geometry = useMemo(() => layoutRects(tree, bounds), [tree, bounds]);
  const splitters = useMemo(() => listSplitters(tree, bounds), [tree, bounds]);
  const preview = drop ? dropPreviewRect(tree, bounds, drop) : null;
  const panelIds = collectPanelIds(tree);

  const localPoint = (event: { clientX: number; clientY: number }) => {
    const rect = hostRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const startDrag = (panelId: string, event: ReactPointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    document.body.classList.add("tile-dragging");
    const move = (pointer: PointerEvent) => {
      setDrop(normalizeDrop(hitDropTarget(treeRef.current, boundsRef.current, localPoint(pointer), panelId)));
    };
    const stop = (pointer: PointerEvent) => {
      const target = normalizeDrop(hitDropTarget(treeRef.current, boundsRef.current, localPoint(pointer), panelId));
      if (target) onTreeChange(dockPanel(treeRef.current, panelId, target) as Tree);
      setDrop(null);
      document.body.classList.remove("tile-dragging");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const startSplitResize = (splitId: string, dir: string, event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    document.body.classList.add(dir === "row" ? "tile-resizing-x" : "tile-resizing-y");
    const move = (pointer: PointerEvent) => {
      const current = listSplitters(treeRef.current, boundsRef.current).edges.find((edge) => edge.splitId === splitId);
      if (!current) return;
      const point = localPoint(pointer);
      const ratio = dir === "row"
        ? (point.x - current.bounds.x) / current.bounds.w
        : (point.y - current.bounds.y) / current.bounds.h;
      onTreeChange(resizeSplit(treeRef.current, splitId, ratio, boundsRef.current) as Tree);
    };
    const stop = () => {
      document.body.classList.remove("tile-resizing-x", "tile-resizing-y");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const startCornerResize = (verticalSplitId: string, horizontalSplitId: string, event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    document.body.classList.add("tile-resizing-corner");
    const move = (pointer: PointerEvent) => {
      const current = listSplitters(treeRef.current, boundsRef.current);
      const vertical = current.edges.find((edge) => edge.splitId === verticalSplitId);
      const horizontal = current.edges.find((edge) => edge.splitId === horizontalSplitId);
      if (!vertical || !horizontal) return;
      const point = localPoint(pointer);
      const ratioX = (point.x - vertical.bounds.x) / vertical.bounds.w;
      const ratioY = (point.y - horizontal.bounds.y) / horizontal.bounds.h;
      onTreeChange(resizeCorner(treeRef.current, { verticalSplitId, horizontalSplitId, ratioX, ratioY }, boundsRef.current) as Tree);
    };
    const stop = () => {
      document.body.classList.remove("tile-resizing-corner");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const closePanelById = useCallback((panelId: string) => {
    onTreeChange(closePanel(treeRef.current, panelId) as Tree);
  }, [onTreeChange]);

  const toggleCollapseById = useCallback((panelId: string) => {
    onTreeChange(togglePanelCollapse(treeRef.current, panelId, boundsRef.current) as Tree);
  }, [onTreeChange]);

  return (
    <div className="tile-workspace" ref={hostRef} data-testid="tile-workspace" data-panel-count={panelIds.length}>
      {geometry.leaves.length === 0 ? (
        <div className="tile-empty">
          <button type="button" className="tile-empty-add" onClick={onAddPanelRequest}>+ Add Panel</button>
        </div>
      ) : geometry.leaves.map((leaf) => {
        const meta = PANEL_META[leaf.panelId as keyof typeof PANEL_META];
        const collapsed = findLeaf(tree, leaf.panelId)?.collapsed === true;
        return (
          <section
            key={leaf.id}
            className={`tile-panel tile-panel-${leaf.panelId}${collapsed ? " is-collapsed" : ""}`}
            data-testid="tile-panel"
            data-panel-id={leaf.panelId}
            data-panel-collapsed={collapsed ? "true" : "false"}
            style={{ left: leaf.rect.x, top: leaf.rect.y, width: leaf.rect.w, height: leaf.rect.h }}
          >
            <header
              className="tile-panel-header"
              data-testid="tile-panel-header"
              onPointerDown={(event) => startDrag(leaf.panelId, event)}
              onDoubleClick={() => toggleCollapseById(leaf.panelId)}
            >
              <span className="tile-drag-handle" aria-hidden="true" />
              <span className="tile-panel-title">{meta?.title ?? leaf.panelId}</span>
              <button
                type="button"
                className="tile-panel-collapse"
                aria-label={collapsed ? `Expand ${meta?.title ?? leaf.panelId}` : `Collapse ${meta?.title ?? leaf.panelId}`}
                title={collapsed ? `Expand ${meta?.title ?? leaf.panelId}` : `Collapse ${meta?.title ?? leaf.panelId}`}
                aria-expanded={!collapsed}
                data-collapse-panel={leaf.panelId}
                onClick={() => toggleCollapseById(leaf.panelId)}
              >
                {collapsed ? "▸" : "▾"}
              </button>
              <button
                type="button"
                className="tile-panel-close"
                aria-label={`Close ${meta?.title ?? leaf.panelId}`}
                title={`Close ${meta?.title ?? leaf.panelId}`}
                data-close-panel={leaf.panelId}
                onClick={() => closePanelById(leaf.panelId)}
              >
                ×
              </button>
            </header>
            {collapsed ? null : (
              <div className={`${leaf.panelId === "pine" ? "bottom-panel " : ""}tile-panel-body${leaf.panelId === "advanced" || leaf.panelId === "alerts" ? " right-panel" : ""}`}>
                {renderPanel(leaf.panelId)}
              </div>
            )}
          </section>
        );
      })}
      {splitters.edges.map((edge) => (
        <div
          key={edge.splitId}
          className={`tile-splitter ${edge.dir === "row" ? "vertical" : "horizontal"}`}
          role="separator"
          aria-orientation={edge.dir === "row" ? "vertical" : "horizontal"}
          aria-label={edge.dir === "row" ? "Resize columns" : "Resize rows"}
          data-testid="tile-splitter"
          data-split-id={edge.splitId}
          data-split-dir={edge.dir}
          style={edge.dir === "row"
            ? { left: edge.rect.x, top: edge.rect.y, height: edge.rect.h }
            : { left: edge.rect.x, top: edge.rect.y, width: edge.rect.w }}
          onPointerDown={(event) => startSplitResize(edge.splitId, edge.dir, event)}
        />
      ))}
      {splitters.corners.map((corner) => (
        <div
          key={`${corner.verticalSplitId}:${corner.horizontalSplitId}`}
          className="tile-corner"
          data-testid="tile-corner"
          data-vertical-split={corner.verticalSplitId}
          data-horizontal-split={corner.horizontalSplitId}
          style={{ left: corner.x, top: corner.y }}
          onPointerDown={(event) => startCornerResize(corner.verticalSplitId, corner.horizontalSplitId, event)}
        />
      ))}
      {preview && drop && (
        <div
          className="tile-drop-preview"
          data-testid="drop-preview"
          data-drop-edge={drop.edge}
          style={{ left: preview.x, top: preview.y, width: preview.w, height: preview.h }}
        />
      )}
    </div>
  );
}

function normalizeDrop(target: ReturnType<typeof hitDropTarget>): DropTarget {
  if (!target) return null;
  const kind = target.kind === "viewport" ? "viewport" : "panel";
  return { kind, panelId: "panelId" in target ? target.panelId : undefined, edge: target.edge };
}
