import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HelpCircle } from "lucide-react";

interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactNode;
  placement?: "top" | "bottom";
  maxWidth?: number;
  delayMs?: number;
}

/**
 * Lightweight, portal-rendered hover/focus tooltip that never gets clipped
 * by overflow-hidden or scrollable containers and clamps cleanly to the viewport.
 */
export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  placement = "top",
  maxWidth = 270,
  delayMs = 140,
}) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; actualPlacement: "top" | "bottom" }>({
    top: 0,
    left: 0,
    actualPlacement: placement,
  });
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const tooltipId = useId();

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 12;
    const halfMax = maxWidth / 2;

    let actualPlacement = placement;
    if (placement === "top" && rect.top < 90) {
      actualPlacement = "bottom";
    } else if (placement === "bottom" && window.innerHeight - rect.bottom < 90) {
      actualPlacement = "top";
    }

    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(pad + halfMax, Math.min(window.innerWidth - pad - halfMax, centerX));
    const top = actualPlacement === "top" ? rect.top - 8 : rect.bottom + 8;

    setCoords({ top, left: clampedLeft, actualPlacement });
  }, [maxWidth, placement]);

  const show = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      updatePosition();
      setOpen(true);
    }, delayMs);
  };

  const hide = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => updatePosition();
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (!content) return <>{children}</>;

  return (
    <span
      ref={triggerRef}
      className="tooltip-trigger"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      aria-describedby={open ? tooltipId : undefined}
    >
      {children}
      {open &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            className={`ui-tooltip ui-tooltip-${coords.actualPlacement}`}
            style={{
              top: coords.top,
              left: coords.left,
              maxWidth,
            }}
          >
            {content}
          </div>,
          document.body
        )}
    </span>
  );
};

interface InfoTipProps {
  content: React.ReactNode;
  placement?: "top" | "bottom";
  maxWidth?: number;
  size?: number;
}

/** Small subtle `?` icon that reveals a hover tooltip for labels and sliders. */
export const InfoTip: React.FC<InfoTipProps> = ({
  content,
  placement = "top",
  maxWidth = 275,
  size = 12,
}) => (
  <Tooltip content={content} placement={placement} maxWidth={maxWidth}>
    <span className="info-tip-icon" tabIndex={0} aria-label="More info">
      <HelpCircle size={size} />
    </span>
  </Tooltip>
);
