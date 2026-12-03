const sizes = {
  sm: "h-8 w-8 text-xs",
  md: "h-[34px] w-[34px] text-[13px]",
  lg: "h-14 w-14 text-lg",
} as const;

function initials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return letters || "?";
}

export function Avatar({
  name,
  photoUrl,
  size = "md",
}: {
  name: string;
  photoUrl?: string | null;
  size?: keyof typeof sizes;
}) {
  const cls = `inline-flex shrink-0 items-center justify-center rounded-full ${sizes[size]}`;
  if (photoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={photoUrl} alt={`${name} photo`} className={`${cls} object-cover`} />;
  }
  return (
    <span aria-hidden="true" className={`${cls} bg-brand-soft font-bold text-brand`}>
      {initials(name)}
    </span>
  );
}
