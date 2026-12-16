"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

type Placement = "top" | "bottom" | "left" | "right";

export type TourStep = {
  /** Matches an element's `data-tour` attribute. */
  target: string;
  title: string;
  body: string;
  placement?: Placement;
  /** Used when the target is hidden, e.g. a sidebar link inside the closed mobile menu. */
  fallback?: { target: string; body: string };
};

type ActiveStep = { index: number; useFallback: boolean };

const SPOT_PADDING = 6;
const GAP = 12;
const MARGIN = 16;

/** The element for a data-tour name, if it's rendered, visible and interactive (not inside an inert region). */
function findVisibleTarget(name: string): HTMLElement | null {
  const element = document.querySelector<HTMLElement>(`[data-tour="${name}"]`);
  if (!element || element.closest("[inert]")) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  if (rect.right <= 0 || rect.left >= window.innerWidth) return null;
  return element;
}

/** The nearest step from `start` (moving by `direction`) whose target, or fallback target, is on screen. */
function findStep(steps: TourStep[], start: number, direction: 1 | -1): ActiveStep | null {
  for (let index = start; index >= 0 && index < steps.length; index += direction) {
    const step = steps[index];
    if (findVisibleTarget(step.target)) return { index, useFallback: false };
    if (step.fallback && findVisibleTarget(step.fallback.target)) return { index, useFallback: true };
  }
  return null;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * A step-by-step tour: dims the page, spotlights one element and explains it
 * in a popover next to it. Steps whose target isn't on screen are skipped.
 * `onClose(true)` after the last step, `onClose(false)` when skipped.
 */
export function GuidedTour({ steps, onClose }: { steps: TourStep[]; onClose: (finished: boolean) => void }) {
  const [first] = useState(() => findStep(steps, 0, 1));
  const [active, setActive] = useState<ActiveStep | null>(first);
  const spotRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  const step = active ? steps[active.index] : null;
  const targetName = step ? (active?.useFallback && step.fallback ? step.fallback.target : step.target) : null;
  const body = step ? (active?.useFallback && step.fallback ? step.fallback.body : step.body) : "";
  const isLast = active !== null && active.index === steps.length - 1;

  // Positions the spotlight and popover directly on the DOM, so scrolling and resizing don't re-render.
  const position = useCallback(() => {
    const spot = spotRef.current;
    const popover = popoverRef.current;
    if (!spot || !popover || !targetName) return;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    const target = findVisibleTarget(targetName);

    if (!target) {
      // The target went away (e.g. the window was resized): keep the popover readable, centred near the bottom.
      spot.style.opacity = "0";
      popover.style.left = `${Math.max(MARGIN, (viewportWidth - width) / 2)}px`;
      popover.style.top = `${Math.max(MARGIN, viewportHeight - height - MARGIN * 2)}px`;
      return;
    }

    const rect = target.getBoundingClientRect();
    const box = {
      top: rect.top - SPOT_PADDING,
      left: rect.left - SPOT_PADDING,
      right: rect.right + SPOT_PADDING,
      bottom: rect.bottom + SPOT_PADDING,
    };
    spot.style.opacity = "1";
    spot.style.top = `${box.top}px`;
    spot.style.left = `${box.left}px`;
    spot.style.width = `${box.right - box.left}px`;
    spot.style.height = `${box.bottom - box.top}px`;

    const fits: Record<Placement, boolean> = {
      bottom: box.bottom + GAP + height <= viewportHeight - MARGIN,
      top: box.top - GAP - height >= MARGIN,
      right: box.right + GAP + width <= viewportWidth - MARGIN,
      left: box.left - GAP - width >= MARGIN,
    };
    const preferred = step?.placement ?? "bottom";
    const opposite: Record<Placement, Placement> = { top: "bottom", bottom: "top", left: "right", right: "left" };
    const placement = [preferred, opposite[preferred], "bottom", "top", "right", "left"].find((candidate) => fits[candidate as Placement]) as Placement | undefined;

    const centredLeft = clamp(rect.left + rect.width / 2 - width / 2, MARGIN, viewportWidth - width - MARGIN);
    const centredTop = clamp(rect.top + rect.height / 2 - height / 2, MARGIN, viewportHeight - height - MARGIN);
    const coordinates = placement === "bottom" ? { top: box.bottom + GAP, left: centredLeft }
      : placement === "top" ? { top: box.top - GAP - height, left: centredLeft }
      : placement === "right" ? { top: centredTop, left: box.right + GAP }
      : placement === "left" ? { top: centredTop, left: box.left - GAP - width }
      // Nothing fits (a large target on a small screen): pin the popover to the bottom of the screen.
      : { top: viewportHeight - height - MARGIN, left: Math.max(MARGIN, (viewportWidth - width) / 2) };
    popover.style.top = `${coordinates.top}px`;
    popover.style.left = `${coordinates.left}px`;
    popover.dataset.placement = placement ?? "floating";
  }, [targetName, step?.placement]);

  useLayoutEffect(() => {
    if (!targetName) return;
    const target = findVisibleTarget(targetName);
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    position();

    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    const observer = target ? new ResizeObserver(schedule) : null;
    if (target) observer?.observe(target);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      observer?.disconnect();
    };
  }, [targetName, position]);

  // Move focus into the tour on each step and give it back to the page when the tour closes.
  useEffect(() => {
    primaryRef.current?.focus({ preventScroll: true });
  }, [active]);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => previous?.focus({ preventScroll: true });
  }, []);

  if (!active || !step) return null;

  function goNext() {
    const next = active ? findStep(steps, active.index + 1, 1) : null;
    if (next) setActive(next);
    else onClose(true);
  }

  function goBack() {
    const previous = active ? findStep(steps, active.index - 1, -1) : null;
    if (previous) setActive(previous);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose(false);
      return;
    }
    if (event.key !== "Tab") return;
    // Keep keyboard focus inside the popover while the tour is open.
    const focusable = Array.from(popoverRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? []);
    if (!focusable.length) return;
    const firstButton = focusable[0];
    const lastButton = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === firstButton) {
      event.preventDefault();
      lastButton.focus();
    } else if (!event.shiftKey && document.activeElement === lastButton) {
      event.preventDefault();
      firstButton.focus();
    }
  }

  const canGoBack = first !== null && active.index > first.index;

  return createPortal(
    <div className="tour-layer">
      {/* Blocks clicks on the page while the tour is open. */}
      <div className="tour-backdrop" aria-hidden="true" />
      <div ref={spotRef} className="tour-spotlight" aria-hidden="true" />
      <div
        ref={popoverRef}
        className="tour-popover"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        onKeyDown={handleKeyDown}
      >
        <div className="tour-popover-top">
          <span className="tour-kicker">QUICK TOUR</span>
          <span className="tour-count" aria-label={`Step ${active.index + 1} of ${steps.length}`}>{active.index + 1} / {steps.length}</span>
        </div>
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-body">{body}</p>
        <div className="tour-progress" aria-hidden="true">
          {steps.map((item, index) => <span key={item.target} className={index === active.index ? "is-current" : index < active.index ? "is-done" : undefined} />)}
        </div>
        <div className="tour-actions">
          <button type="button" className="tour-skip" onClick={() => onClose(false)}>Skip tour</button>
          <div className="tour-nav">
            {canGoBack && <button type="button" className="tour-back" onClick={goBack}>Back</button>}
            <button ref={primaryRef} type="button" className="tour-next" onClick={goNext}>{isLast ? "Finish" : "Next"}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
