import { type ButtonHTMLAttributes, type ReactNode, useEffect } from "react";
import { X } from "lucide-react";
import { cn } from "../../lib/cn";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "primary",
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const styles: Record<ButtonVariant, string> = {
    primary: "bg-primary text-on-primary hover:bg-primary-deep border border-primary",
    secondary: "bg-surface-white text-on-surface border border-outline-variant hover:bg-surface-container",
    ghost: "bg-transparent text-on-surface-variant hover:bg-surface-container hover:text-on-surface border border-transparent",
    danger: "bg-error-container text-on-error-container border border-error/40 hover:bg-error hover:text-on-error"
  };
  return (
    <button
      {...props}
      className={cn(
        "min-h-[44px] px-gutter-md inline-flex items-center justify-center gap-gutter-xs rounded font-label text-label-md transition-all duration-button-press ease-button-press active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1",
        styles[variant],
        className
      )}
    >
      {children}
    </button>
  );
}

export type BadgeTone = "success" | "warning" | "error" | "info" | "neutral" | "primary";

export function StatusBadge({
  tone = "neutral",
  icon,
  children,
  className
}: {
  tone?: BadgeTone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const tones: Record<BadgeTone, string> = {
    success: "bg-success-container text-on-success-container border-success/30",
    warning: "bg-warning-container text-on-warning-container border-warning/30",
    error: "bg-error-container text-on-error-container border-error/30",
    info: "bg-info-container text-on-info-container border-info/30",
    primary: "bg-primary-container text-on-primary-container border-primary/30",
    neutral: "bg-surface-container text-on-surface-variant border-outline"
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-gutter-sm py-0.5 rounded-sm border font-label text-label-sm",
        tones[tone],
        className
      )}
    >
      {icon}
      <span>{children}</span>
    </span>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-primary-wine/40 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex-1" onClick={onClose} />
      <div className="w-full max-w-lg bg-surface-white border-l border-outline h-full flex flex-col shadow-xl">
        <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-start justify-between gap-gutter-md bg-surface">
          <div>
            <h2 className="font-headline text-headline-md text-on-surface">{title}</h2>
            {subtitle && <p className="font-body text-body-md text-on-surface-variant mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded hover:bg-surface-container text-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X className="w-5 h-5" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-gutter-lg">{children}</div>
      </div>
    </div>
  );
}
