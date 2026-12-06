import React from "react";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { HelpCircle } from "lucide-react";

interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactNode;
  placement?: "top" | "bottom";
  maxWidth?: number;
  delayMs?: number;
}

/** Root provider mounted once in App.tsx so sibling tooltips skip delay smoothly. */
export const TooltipProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <BaseTooltip.Provider delay={300} closeDelay={0}>
    {children}
  </BaseTooltip.Provider>
);

/**
 * Accessible Base UI tooltip with portal positioning, trigger-origin scale,
 * instant sibling hover warmup, hoverable popup, and Escape dismissal.
 */
export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  placement = "top",
  maxWidth = 270,
  delayMs,
}) => {
  if (!content) return <>{children}</>;

  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger
        delay={delayMs}
        render={<span className="tooltip-trigger" />}
      >
        {children}
      </BaseTooltip.Trigger>
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner
          className="ui-tooltip-positioner"
          side={placement}
          sideOffset={8}
          collisionPadding={12}
        >
          <BaseTooltip.Popup className="ui-tooltip" style={{ maxWidth }}>
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
};

interface InfoTipProps {
  content: React.ReactNode;
  placement?: "top" | "bottom";
  maxWidth?: number;
  size?: number;
  label?: string;
}

/** Native focusable `?` button that reveals a Base UI tooltip for metrics and controls. */
export const InfoTip: React.FC<InfoTipProps> = ({
  content,
  placement = "top",
  maxWidth = 275,
  size = 13,
  label = "More information",
}) => (
  <Tooltip content={content} placement={placement} maxWidth={maxWidth}>
    <button type="button" className="info-tip-icon" aria-label={label}>
      <HelpCircle size={size} aria-hidden="true" />
    </button>
  </Tooltip>
);
