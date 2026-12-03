import type { ReactNode } from "react";

export function Card({
  className,
  children,
  as: Tag = "div",
}: {
  className?: string;
  children: ReactNode;
  as?: "div" | "section" | "article" | "li";
}) {
  return (
    <Tag className={`rounded-2xl border border-line bg-white p-4${className ? ` ${className}` : ""}`}>
      {children}
    </Tag>
  );
}
