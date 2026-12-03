export type RouteStop = {
  name: string;
  time?: string;
  role?: "pickup" | "dropoff" | "start" | "end";
  dim?: boolean;
};

export function RouteLine({ stops }: { stops: RouteStop[] }) {
  return (
    <ol className="flex flex-col">
      {stops.map((s, i) => {
        const last = i === stops.length - 1;
        const filled = s.role === "pickup" || s.role === "dropoff" || s.role === "end" || last;
        return (
          <li key={`${s.name}-${i}`} className={`flex gap-3 ${s.dim ? "opacity-60" : ""}`}>
            <span className="w-11 shrink-0 pt-px text-sm font-bold">{s.time ?? ""}</span>
            <span className="flex w-3 shrink-0 flex-col items-center" aria-hidden="true">
              <span
                className={`mt-1 h-2.5 w-2.5 rounded-full border-[2.5px] border-brand ${filled ? "bg-brand" : "bg-white"}`}
              />
              {!last && <span className="my-0.5 w-0.5 flex-1 bg-brand" />}
            </span>
            <span className={`min-w-0 flex-1 break-words pb-3.5 text-sm ${s.role ? "font-semibold" : ""}`}>
              {s.name}
              {s.role === "pickup" && <span className="block text-xs font-semibold text-brand">Your pickup</span>}
              {s.role === "dropoff" && <span className="block text-xs font-semibold text-brand">Your drop-off</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
