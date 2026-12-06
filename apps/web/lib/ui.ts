/** Shared iOS-style class lists for controls that repeat across panels. */

export const inputClass =
  "h-11 w-full rounded-xl bg-surface px-3.5 text-base text-foreground outline-none transition-shadow placeholder:text-muted/70 focus:ring-2 focus:ring-accent/50 disabled:text-muted";

export const fieldLabelClass =
  "block text-[13px] text-muted [&>input]:mt-1.5 [&>select]:mt-1.5 [&>textarea]:mt-1.5";

export const primaryButtonClass =
  "inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-accent px-5 text-[15px] font-semibold text-accent-foreground transition-opacity active:opacity-70 disabled:opacity-40";

export const secondaryButtonClass =
  "inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-surface px-4 text-[15px] font-semibold text-accent transition-opacity active:opacity-60 disabled:opacity-40";

/** A tinted text button, as in an iOS list row or bar. */
export const plainButtonClass =
  "inline-flex min-h-9 items-center gap-1 rounded-lg text-[15px] text-accent transition-opacity active:opacity-50 disabled:opacity-40";

export const cardClass = "rounded-2xl bg-card";

/** The small caption above a grouped section. */
export const sectionTitleClass = "px-4 pb-2 text-[13px] font-normal text-muted";
