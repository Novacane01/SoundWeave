import React from "react";
import { AlertDialog } from "@base-ui/react/alert-dialog";

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
}

/**
 * Accessible confirmation dialog built on Base UI AlertDialog.
 * Traps focus, handles Escape, names the consequence, and uses verb+object buttons.
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  destructive = true,
  busy = false,
  onConfirm,
}) => {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="drawer-backdrop" style={{ zIndex: 70 }} />
        <AlertDialog.Popup className="confirm-dialog-panel">
          <AlertDialog.Title
            style={{
              margin: 0,
              fontSize: "1.05rem",
              fontWeight: 600,
              letterSpacing: "-0.015em",
              color: "var(--ink-primary)",
            }}
          >
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description
            style={{
              margin: 0,
              fontSize: "var(--text-sm)",
              lineHeight: 1.55,
              color: "var(--ink-secondary)",
            }}
          >
            {description}
          </AlertDialog.Description>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
            <AlertDialog.Close className="btn" disabled={busy}>
              {cancelLabel}
            </AlertDialog.Close>
            <button
              type="button"
              className={destructive ? "btn btn-danger" : "btn btn-primary"}
              disabled={busy}
              onClick={onConfirm}
            >
              {confirmLabel}
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
};
