import React from "react";

interface RefetchBarProps {
  active: boolean;
  label?: string;
}

/**
 * Zero-shift 3px sweeping Studio Emerald progress indicator anchored flush to
 * the top edge of a `.refetch-surface` container during background refetches.
 */
export const RefetchBar: React.FC<RefetchBarProps> = ({
  active,
  label = "Updating data",
}) => {
  return (
    <div
      className="refetch-bar-overlay"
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
