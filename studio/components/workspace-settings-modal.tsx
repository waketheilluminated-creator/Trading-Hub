"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { PANEL_IDS, PANEL_META, collectPanelIds } from "@/lib/workspace-layout.js";
import type { UserFeatures } from "@/lib/user-features.ts";

const FEATURE_LABELS: Record<string, string> = {
  advanced: "Advanced Panel (Derivatives / Options / Order Flow)",
  alerts: "Alerts Panel",
  pine: "Pine Console Terminal",
};

export function WorkspaceSettingsModal({
  open,
  tree,
  features,
  onClose,
  onTogglePanel,
  onFeatures,
}: {
  open: boolean;
  tree: unknown;
  features: UserFeatures;
  onClose: () => void;
  onTogglePanel: (panelId: string) => void;
  onFeatures: (next: UserFeatures) => void;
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
        aria-label="Personal Settings"
        data-settings-modal="true"
        ref={rootRef}
      >
        <header>
          <h2>Personal Settings</h2>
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
          {PANEL_IDS.filter((id) => id === "advanced" || id === "alerts" || id === "pine").map((id) => (
            <li key={id}>
              <label>
                <input
                  type="checkbox"
                  checked={openIds.has(id)}
                  onChange={() => onTogglePanel(id)}
                />
                <span>{FEATURE_LABELS[id] ?? PANEL_META[id as keyof typeof PANEL_META].title}</span>
              </label>
            </li>
          ))}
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
        <p className="ws-settings-foot">
          <Link prefetch={false} href="/settings">Alert email settings</Link>
        </p>
      </div>
    </div>
  );
}
