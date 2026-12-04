import { useEffect, useState } from "react";
import {
  findAiComponentElement,
  getAiComponentId,
  useAIVisualEditor,
} from "../../hooks/useAIVisualEditor";

interface HighlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function measureComponentRect(componentId: string): HighlightRect | null {
  if (typeof document === "undefined") return null;
  const el = findAiComponentElement(componentId, document);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  };
}

function findEditableTarget(target: EventTarget | null): string | null {
  if (!target || !(target instanceof Element)) return null;
  if (target.closest('[data-ai-editor-ui="true"]')) return null;
  const node = target.closest<HTMLElement>("[data-ai-component], [data-ai-component-id]");
  return getAiComponentId(node);
}

export function ComponentHighlighter() {
  const {
    canEdit,
    isOpen,
    interactionMode,
    hoveredComponentId,
    selectedComponentId,
    components,
    setHoveredComponentId,
    selectComponent,
  } = useAIVisualEditor();

  const [hoveredRect, setHoveredRect] = useState<HighlightRect | null>(null);
  const [selectedRect, setSelectedRect] = useState<HighlightRect | null>(null);

  useEffect(() => {
    if (!canEdit || !isOpen || interactionMode !== "select") {
      setHoveredComponentId(null);
      return;
    }

    const onPointerMove = (event: PointerEvent) => {
      const id = findEditableTarget(event.target);
      setHoveredComponentId(id);
    };

    const onCapturePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-ai-editor-ui="true"]')) {
        return;
      }
      const id = findEditableTarget(event.target);
      if (id) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const onCaptureClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-ai-editor-ui="true"]')) {
        return;
      }
      const id = findEditableTarget(event.target);
      event.preventDefault();
      event.stopPropagation();
      if (id) {
        selectComponent(id);
      }
    };

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerdown", onCapturePointerDown, true);
    document.addEventListener("click", onCaptureClick, true);

    return () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerdown", onCapturePointerDown, true);
      document.removeEventListener("click", onCaptureClick, true);
    };
  }, [canEdit, interactionMode, isOpen, selectComponent, setHoveredComponentId]);

  useEffect(() => {
    if (!canEdit || !isOpen) {
      setHoveredRect(null);
      setSelectedRect(null);
      return;
    }

    let rafId = 0;
    const syncRects = () => {
      setHoveredRect(hoveredComponentId ? measureComponentRect(hoveredComponentId) : null);
      setSelectedRect(selectedComponentId ? measureComponentRect(selectedComponentId) : null);
    };

    syncRects();
    const onScrollOrResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(syncRects);
    };
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [canEdit, hoveredComponentId, isOpen, selectedComponentId]);

  if (!canEdit || !isOpen) return null;

  const labelFor = (id: string | null) =>
    components.find((c) => c.componentId === id)?.label ?? id ?? "";

  return (
    <>
      {hoveredRect && hoveredComponentId && hoveredComponentId !== selectedComponentId ? (
        <div
          data-ai-editor-ui="true"
          className="pm-ai-highlight-box"
          style={{
            top: hoveredRect.top,
            left: hoveredRect.left,
            width: hoveredRect.width,
            height: hoveredRect.height,
          }}
        >
          <span className="pm-ai-highlight-badge">
            <span>✎</span>
            <span>{labelFor(hoveredComponentId)}</span>
          </span>
        </div>
      ) : null}

      {selectedRect && selectedComponentId ? (
        <div
          data-ai-editor-ui="true"
          data-testid="ai-visual-editor-selected-highlight"
          className="pm-ai-highlight-box is-selected"
          style={{
            top: selectedRect.top,
            left: selectedRect.left,
            width: selectedRect.width,
            height: selectedRect.height,
          }}
        >
          <span className="pm-ai-highlight-badge">
            <span>✓</span>
            <span>{labelFor(selectedComponentId)}</span>
          </span>
        </div>
      ) : null}
    </>
  );
}
