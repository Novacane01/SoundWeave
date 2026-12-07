import React from "react";

interface RefetchBarProps {
  active: boolean;
  label?: string;
  overlay?: boolean;
}

/**
 * Zero-shift 3px sweeping Studio Emerald progress indicator for background refetches.
 * When `overlay` is true (default), anchors flush to the top edge of its positioned parent
 * so toggling `active` never shifts layout.
 */
export const RefetchBar: React.FC<RefetchBarProps> = ({
  active,
  label = "Updating data",
  overlay = true,
}) => {
  return (
    <div
      className={overlay ? "refetch-bar-overlay" : "refetch-bar-inline"}
      data-active={active ? "true" : "false"}
      role={active ? "status" : undefined}
      aria-live={active ? "polite" : undefined}
      aria-label={active ? label : undefined}
      aria-hidden={!active}
    >
      <div className="loading-bar-track">
        {active && <div className="loading-bar-fill" />}
      </div>
    </div>
  );
};
