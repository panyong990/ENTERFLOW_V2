import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { createPortal } from "react-dom";

type Props = Omit<ComponentPropsWithoutRef<"input">, "defaultValue" | "list" | "onChange" | "value"> & {
  value: string;
  options: readonly string[];
  onValueChange: (value: string) => void;
  allowCustom?: boolean;
};

const forSearch = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").trim().toLocaleLowerCase();
const exact = (text: string) => text.trim().toLocaleLowerCase();

function positionMenu(input: HTMLElement, menu: HTMLElement) {
  const rect = input.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? document.documentElement.clientWidth;
  const height = viewport?.height ?? document.documentElement.clientHeight;
  const gap = 4;
  const margin = 8;
  const below = top + height - rect.bottom - gap - margin;
  const above = rect.top - top - gap - margin;
  const menuWidth = Math.min(rect.width, width - 2 * margin);
  menu.style.width = `${menuWidth}px`;
  menu.style.left = `${Math.max(left + margin, Math.min(rect.left, left + width - menuWidth - margin))}px`;
  const openAbove = below < Math.min(240, menu.scrollHeight) && above > below;
  menu.style.maxHeight = `${Math.max(0, Math.min(240, openAbove ? above : below))}px`;
  menu.style.top = `${openAbove ? rect.top - gap - menu.offsetHeight : rect.bottom + gap}px`;
  menu.style.visibility = rect.bottom > top && rect.top < top + height ? "visible" : "hidden";
}

export function SearchableInput({ value, options, onValueChange, allowCustom = false, ...props }: Props) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const text = allowCustom ? value : (draft ?? value);
  const query = searching ? forSearch(text) : "";
  const results = query ? options.filter(option => forSearch(option).includes(query)) : options;
  const expanded = open && !props.disabled && options.length > 0;
  const activeId = expanded && results[active] !== undefined ? `${listId}-${active}` : undefined;
  const topLayer = typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";

  useLayoutEffect(() => {
    const anchor = input.current;
    const popup = menu.current;
    if (!expanded || !anchor || !popup) return;
    if (topLayer) {
      popup.setAttribute("popover", "manual");
      popup.showPopover();
    }
    const position = () => positionMenu(anchor, popup);
    const onScroll = (event: Event) => { if (event.target !== popup) position(); };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(anchor);
    observer.observe(popup);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
      if (topLayer && popup.matches(":popover-open")) popup.hidePopover();
    };
  }, [expanded, topLayer]);

  useLayoutEffect(() => {
    const popup = menu.current;
    const option = activeId ? document.getElementById(activeId) : null;
    if (!popup || !option) return;
    const popupRect = popup.getBoundingClientRect();
    const optionRect = option.getBoundingClientRect();
    if (optionRect.bottom > popupRect.bottom) popup.scrollTop += optionRect.bottom - popupRect.bottom;
    if (optionRect.top < popupRect.top) popup.scrollTop -= popupRect.top - optionRect.top;
  }, [activeId]);

  function close() {
    setOpen(false);
    setSearching(false);
    setDraft(null);
    setActive(-1);
  }

  function select(option: string) {
    if (option !== value) onValueChange(option);
    close();
  }

  const popup = expanded && <div ref={menu} data-combobox-popup className="pointer-events-auto fixed inset-auto z-[100] m-0 box-border overflow-auto overscroll-contain rounded-md border border-slate-200 bg-white p-1 font-dm text-sm text-slate-800 shadow-lg" style={{ visibility: "hidden" }}>
    <div id={listId} role="listbox" aria-label="Suggestions" onMouseDown={event => event.preventDefault()}>
      {results.map((option, index) => (
        <div key={option} id={`${listId}-${index}`} role="option" aria-selected={activeId ? index === active : option === value}
          className={`cursor-pointer break-words rounded px-2 py-1.5 hover:bg-red-50 hover:text-red-800 ${index === active ? "bg-red-100 text-red-900" : option === value ? "bg-red-50 font-semibold text-red-800" : ""}`}
          onClick={() => select(option)}>
          {option}
        </div>
      ))}
    </div>
    {results.length === 0 && <div role="status" className="px-2 py-1.5 text-slate-600">No matching suggestions</div>}
  </div>;

  return <>
    <input {...props} ref={input} value={text} autoComplete="off"
      role={options.length ? "combobox" : undefined}
      aria-autocomplete={options.length ? "list" : undefined}
      aria-expanded={options.length ? expanded : undefined}
      aria-controls={expanded ? listId : undefined}
      aria-activedescendant={activeId}
      onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
      onBlur={() => {
        if (!allowCustom && draft === "" && value) onValueChange("");
        close();
      }}
      onChange={event => {
        const next = event.currentTarget.value;
        setOpen(true);
        setSearching(true);
        setActive(-1);
        if (allowCustom) {
          onValueChange(next);
          return;
        }
        setDraft(next);
        const match = options.find(option => exact(option) === exact(next));
        if (match && match !== value) onValueChange(match);
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" && expanded) {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
          event.preventDefault();
          setOpen(true);
          const last = results.length - 1;
          const next = event.key === "ArrowDown" ? (active >= last ? 0 : active + 1) : (active <= 0 ? last : active - 1);
          setActive(next);
        } else if (event.key === "Enter" && expanded) {
          if (activeId) {
            event.preventDefault();
            select(results[active]);
          } else if (!allowCustom && draft !== null) {
            event.preventDefault();
            if (!draft && value) onValueChange("");
            close();
          }
        }
      }} />
    {popup && (topLayer ? popup : createPortal(popup, document.body))}
  </>;
}
