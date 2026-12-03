import Link from "next/link";
import type { ReactNode } from "react";
import { IconArrowLeft } from "./icons";

export function PageHeader({
  title,
  back,
  children,
}: {
  title: string;
  back?: { href: string; label: string };
  children?: ReactNode;
}) {
  return (
    <header className="mb-4">
      {back && (
        <Link href={back.href} className="mb-2 inline-flex items-center gap-1 text-sm font-semibold text-brand">
          <IconArrowLeft className="h-4 w-4" />
          {back.label}
        </Link>
      )}
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </header>
  );
}
