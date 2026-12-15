import type { InputHTMLAttributes } from "react";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
}

export function Input({ label, hint, id, className = "", ...props }: InputProps) {
  const inputId = id ?? props.name ?? "skribbly-input";
  return (
    <div className="field">
      <label className="field__label" htmlFor={inputId}>{label}</label>
      <input
        className={"text-input" + (className ? " " + className : "")}
        id={inputId}
        {...props}
      />
      {hint ? <p className="field__hint">{hint}</p> : null}
    </div>
  );
}
