"use client";

import { useEffect, useRef, useState } from "react";
import { PANEL_IDS, PANEL_META, collectPanelIds } from "@/lib/workspace-layout.js";

type LayoutMenuProps = {
  tree: unknown;
  onTogglePanel: (panelId: string) => void;
  onPreset: (name: "default-desk" | "pure-chart") => void;
  onReset: () => void;
};

export function LayoutMenu({ tree, onTogglePanel, onPreset, onReset }: LayoutMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const openIds = new Set(collectPanelIds(tree));

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="layout-menu" ref={rootRef}>
      <button
        type="button"
        className={`layout-menu-button${open ? " open" : ""}`}
        aria-label="Layout"
        title="Layout"
        aria-expanded={open}
        aria-haspopup="menu"
        data-testid="layout-menu-button"
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">+</span>
      </button>
      {open && (
        <div className="layout-menu-popover" role="menu" aria-label="Workspace layout" data-testid="layout-menu">
          <p className="layout-menu-kicker">Panels</p>
          {PANEL_IDS.map((id) => {
            const meta = PANEL_META[id as keyof typeof PANEL_META];
            const checked = openIds.has(id);
            return (
              <button
                key={id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={checked}
                className={`layout-menu-item${checked ? " on" : ""}`}
                data-panel-toggle={id}
                onClick={() => onTogglePanel(id)}
              >
                <span>{meta.title}</span>
                <em>{checked ? "On" : "Off"}</em>
              </button>
            );
          })}
          <p className="layout-menu-kicker">Presets</p>
          <button type="button" role="menuitem" className="layout-menu-item" data-layout-preset="default-desk" onClick={() => { onPreset("default-desk"); setOpen(false); }}>Default Desk</button>
          <button type="button" role="menuitem" className="layout-menu-item" data-layout-preset="pure-chart" onClick={() => { onPreset("pure-chart"); setOpen(false); }}>Pure Chart</button>
          <button type="button" role="menuitem" className="layout-menu-item" data-layout-reset="true" onClick={() => { onReset(); setOpen(false); }}>Reset Layout</button>
        </div>
      )}
    </div>
  );
}
