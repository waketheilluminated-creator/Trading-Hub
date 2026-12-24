"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { PANEL_IDS, PANEL_META, collectPanelIds } from "@/lib/workspace-layout.js";
import type { UserFeatures } from "@/lib/user-features.ts";

export function WorkspaceSettingsModal({
  open,
  tree,
  features,
  onClose,
  onTogglePanel,
  onFeatures,
  onPreset,
  onReset,
}: {
  open: boolean;
  tree: unknown;
  features: UserFeatures;
  onClose: () => void;
  onTogglePanel: (panelId: string) => void;
  onFeatures: (next: UserFeatures) => void;
  onPreset: (name: "default-desk" | "pure-chart") => void;
  onReset: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const openIds = new Set(collectPanelIds(tree));

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="ws-settings-scrim">
      <button type="button" className="ws-settings-dismiss" aria-label="Close settings overlay" onClick={onClose} />
      <div
        className="ws-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Settings and layout"
        data-settings-modal="true"
        ref={rootRef}
      >
        <header>
          <h2>Settings & Layout</h2>
          <button type="button" aria-label="Close settings" onClick={onClose}>×</button>
        </header>
        <p className="ws-settings-kicker">Features</p>
        <ul className="ws-settings-features">
          <li>
            <label>
              <input
                type="checkbox"
                checked={features.gex}
                onChange={(event) => onFeatures({ ...features, gex: event.target.checked })}
              />
              <span>GEX (Gamma Exposure)</span>
            </label>
          </li>
          <li>
            <label>
              <input
                type="checkbox"
                checked={features.newsShortcut}
                onChange={(event) => onFeatures({ ...features, newsShortcut: event.target.checked })}
              />
              <span>News Flow Shortcut</span>
            </label>
          </li>
        </ul>
        <p className="ws-settings-kicker">Panels</p>
        <ul className="ws-settings-features">
          {PANEL_IDS.filter((id) => id !== "ai").map((id) => (
            <li key={id}>
              <label>
                <input
                  type="checkbox"
                  checked={openIds.has(id)}
                  onChange={() => onTogglePanel(id)}
                  data-panel-toggle={id}
                />
                <span>{PANEL_META[id as keyof typeof PANEL_META].title}</span>
              </label>
            </li>
          ))}
        </ul>
        <p className="ws-settings-kicker">Layout</p>
        <div className="ws-settings-presets">
          <button type="button" data-layout-preset="default-desk" onClick={() => { onPreset("default-desk"); onClose(); }}>Default Desk</button>
          <button type="button" data-layout-preset="pure-chart" onClick={() => { onPreset("pure-chart"); onClose(); }}>Pure Chart</button>
          <button type="button" data-layout-reset="true" onClick={() => { onReset(); onClose(); }}>Reset Layout</button>
        </div>
        <p className="ws-settings-foot">
          <Link prefetch={false} href="/settings">Alert email settings</Link>
        </p>
      </div>
    </div>
  );
}
