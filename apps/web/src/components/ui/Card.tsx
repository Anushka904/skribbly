import type { HTMLAttributes } from "react";

interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "section" | "article";
}

export function Card({ as = "section", className = "", children, ...props }: CardProps) {
  const classNames = "paper-card" + (className ? " " + className : "");
  if (as === "article") return <article className={classNames} {...props}>{children}</article>;
  if (as === "section") return <section className={classNames} {...props}>{children}</section>;
  return <div className={classNames} {...props}>{children}</div>;
}
