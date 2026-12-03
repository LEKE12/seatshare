import Link from "next/link";
import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "outline" | "accent" | "danger" | "ghost";

const base =
  "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-center text-[15px] font-semibold disabled:opacity-50";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-brand text-white",
  outline: "border-[1.5px] border-brand bg-white text-brand",
  accent: "bg-accent text-ink",
  danger: "bg-danger text-white",
  ghost: "text-brand",
};

export function buttonClass(variant: ButtonVariant = "primary", full = false): string {
  return `${base} ${variants[variant]}${full ? " w-full" : ""}`;
}

export function Button({
  variant = "primary",
  href,
  full,
  className,
  type,
  children,
  ...rest
}: { variant?: ButtonVariant; href?: string; full?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const cls = `${buttonClass(variant, full)}${className ? ` ${className}` : ""}`;
  if (href) {
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <button type={type ?? "button"} className={cls} {...rest}>
      {children}
    </button>
  );
}
