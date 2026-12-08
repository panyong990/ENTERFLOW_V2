import { useRef, useState, type ComponentPropsWithoutRef } from "react";
import { representativeNameEntryError } from "../lib/registrationPolicy.mjs";

type Props = Omit<ComponentPropsWithoutRef<"input">, "onChange" | "value"> & {
  value: string;
  onValueChange: (value: string) => void;
};

export function RepresentativeNameInput({ value, onValueChange, ...props }: Props) {
  const composing = useRef(false);
  const [composition, setComposition] = useState<string | null>(null);

  // Validate the committed value without interfering with an IME's intermediate text.
  return <input {...props} value={composition ?? value}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={event => {
      composing.current = false;
      setComposition(null);
      onValueChange(event.currentTarget.value);
    }}
    onPaste={event => {
      if (composing.current) return;
      const input = event.currentTarget;
      const text = event.clipboardData.getData("text/plain");
      if (!text) return;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      const next = input.value.slice(0, start) + text + input.value.slice(end);
      if (representativeNameEntryError(next)) {
        event.preventDefault();
        onValueChange(next);
      }
    }}
    onChange={event => {
      const text = event.currentTarget.value;
      if (composing.current) setComposition(text);
      else onValueChange(text);
    }} />;
}
