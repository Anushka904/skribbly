import type { ReactNode } from "react";

type WindowTone = "sky" | "pink" | "meadow" | "butter" | "grape";

interface WindowPanelProps {
  title: string;
  tone?: WindowTone;
  actions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  as?: "section" | "div" | "aside";
  "aria-label"?: string;
  children: ReactNode;
}

/** A retro-OS window: title bar with pixel controls, then a padded body. */
export function WindowPanel({
  title,
  tone = "sky",
  actions,
  className = "",
  bodyClassName = "",
  as: Tag = "section",
  children,
  ...rest
}: WindowPanelProps) {
  return (
    <Tag
      aria-label={rest["aria-label"] ?? title}
      className={"window window--" + tone + (className ? " " + className : "")}
    >
      <div className="window__bar">
        <span aria-hidden="true" className="window__dots"><i /><i /><i /></span>
        <span className="window__title">{title}</span>
        {actions ? <span className="window__actions">{actions}</span> : null}
      </div>
      <div className={"window__body" + (bodyClassName ? " " + bodyClassName : "")}>{children}</div>
    </Tag>
  );
}
