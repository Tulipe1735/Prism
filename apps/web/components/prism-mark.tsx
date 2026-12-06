import type { ReactNode } from "react";

/** The app icon: a light prism on an iOS-style squircle. */
export function PrismMark({ className = "size-8" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-[28%] bg-[linear-gradient(145deg,#5e5ce6_0%,#0a84ff_55%,#64d2ff_100%)] shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_4px_12px_-4px_rgb(10_132_255/0.6)] ${className}`}
    >
      <svg viewBox="0 0 24 24" className="size-[58%]" fill="none">
        <path
          d="M12 3.5 21 19.5H3Z"
          fill="rgb(255 255 255 / 0.22)"
          stroke="#fff"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path d="M12 3.5 9.5 19.5" stroke="rgb(255 255 255 / 0.7)" strokeWidth="1.2" />
      </svg>
    </span>
  );
}

/** A focused single-task page: the mark, a large title and one card. */
export function CenteredPage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-grouped px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] text-foreground">
      <div className="w-full max-w-sm animate-pop-in">
        <div className="flex flex-col items-center gap-4 text-center">
          <PrismMark className="size-16" />
          <h1 className="text-[28px] leading-tight font-bold tracking-tight">
            {title}
          </h1>
        </div>
        <div className="mt-8">{children}</div>
      </div>
    </main>
  );
}
