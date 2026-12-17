// Instant-feedback skeletons for route transitions. The App Router keeps the
// OLD page on screen until the new one's server render completes — without a
// loading boundary a ~1s render reads as a frozen app. Every tab mounts one
// of these so a click paints within a frame. Same shell as the real page:
// a white header, then either a scrolling body or a master–detail workbench.

function Bar({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-[#ebe9e3] ${className}`} />;
}

export function PageSkeleton({
  title,
  variant = "table",
}: {
  title: string;
  /** table: a single scrolling body. drill: master–detail workbench. */
  variant?: "table" | "drill";
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col" role="status" aria-label={`Loading ${title}…`}>
      <header className="flex shrink-0 items-center gap-5 border-b border-[var(--line)] bg-white px-4 py-4 md:px-7">
        <div className="space-y-1.5">
          <div className="text-xl font-semibold leading-[26px] text-[var(--disabled)]">{title}</div>
          <Bar className="h-3 w-64" />
        </div>
        <Bar className="ml-auto h-8 w-48" />
      </header>
      {variant === "drill" ? (
        <div className="flex min-h-0 flex-1">
          <div className="hidden w-[clamp(220px,26vw,320px)] shrink-0 space-y-2 border-r border-[var(--line)] bg-[var(--master)] p-4 md:block">
            {Array.from({ length: 9 }, (_, i) => (
              <Bar key={i} className="h-10" />
            ))}
          </div>
          <div className="flex-1 space-y-5 px-4 py-6 md:px-8">
            <Bar className="h-8 w-80" />
            <Bar className="h-14" />
            <Bar className="h-64" />
          </div>
        </div>
      ) : (
        <div className="flex-1 space-y-5 px-4 py-5 md:px-7">
          <Bar className="h-20" />
          <Bar className="h-80" />
        </div>
      )}
    </div>
  );
}
