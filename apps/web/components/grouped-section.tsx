import type { ReactNode } from "react";

/** An iOS inset grouped section: a caption, one rounded card, an optional footnote. */
export function GroupedSection({
  title,
  action,
  footer,
  children,
}: {
  title: string;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="px-4 pt-6 first:pt-1">
      <div className="flex min-h-7 items-end justify-between gap-2 px-4 pb-1.5">
        <h3 className="text-[13px] text-muted">{title}</h3>
        {action}
      </div>
      <div className="rounded-2xl bg-card">{children}</div>
      {footer && <p className="px-4 pt-2 text-[13px] text-muted">{footer}</p>}
    </section>
  );
}
