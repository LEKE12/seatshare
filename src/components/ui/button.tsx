import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from "react";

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
    // Button-only attributes make no sense on a link; everything else (aria-*, id, data-*, handlers) passes through.
    const {
      disabled: _d, form: _f, formAction: _fa, formEncType: _fe, formMethod: _fm, formNoValidate: _fn,
      formTarget: _ft, name: _n, value: _v, ...linkProps
    } = rest;
    void [_d, _f, _fa, _fe, _fm, _fn, _ft, _n, _v];
    return (
      <Link href={href} {...(linkProps as unknown as AnchorHTMLAttributes<HTMLAnchorElement>)} className={cls}>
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
