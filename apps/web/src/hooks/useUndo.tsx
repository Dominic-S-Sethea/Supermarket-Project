import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { playSoundEvent } from "../utils/soundEngine";

const MAX_HISTORY = 50;

export interface UndoAction {
  id: string;
  description: string;
  category?: "task" | "canvas" | "project" | "general";
  undo: () => Promise<void> | void;
  redo: () => Promise<void> | void;
  timestamp: number;
}

export interface UndoFeedback {
  message: string;
  type: "undo" | "redo" | "action";
  timestamp: number;
}

export interface UndoContextValue {
  undoStack: UndoAction[];
  redoStack: UndoAction[];
  canUndo: boolean;
  canRedo: boolean;
  isExecuting: boolean;
  lastAction: UndoAction | null;
  lastFeedback: UndoFeedback | null;
  pushAction: (action: Omit<UndoAction, "id" | "timestamp">) => void;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
  clearHistory: () => void;
}

const UndoContext = createContext<UndoContextValue | null>(null);

function isInputElement(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toUpperCase();
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  return Boolean(target.isContentEditable);
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const [redoStack, setRedoStack] = useState<UndoAction[]>([]);
  const [isExecuting, setIsExecuting] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<UndoFeedback | null>(null);

  const isExecutingRef = useRef(false);
  const undoStackRef = useRef<UndoAction[]>([]);
  const redoStackRef = useRef<UndoAction[]>([]);
  undoStackRef.current = undoStack;
  redoStackRef.current = redoStack;

  const feedbackTimerRef = useRef<number | null>(null);
  const lastAuthUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const showFeedback = useCallback(
    (message: string, type: "undo" | "redo" | "action") => {
      if (feedbackTimerRef.current) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      setLastFeedback({ message, type, timestamp: Date.now() });
      feedbackTimerRef.current = window.setTimeout(() => {
        setLastFeedback(null);
      }, 4000);
    },
    [],
  );

  const pushAction = useCallback(
    (actionData: Omit<UndoAction, "id" | "timestamp">) => {
      const newAction: UndoAction = {
        ...actionData,
        id: `undo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
      };

      setUndoStack((prev) => [newAction, ...prev].slice(0, MAX_HISTORY));
      setRedoStack([]);
      showFeedback(newAction.description, "action");
    },
    [showFeedback],
  );

  const undo = useCallback(async (): Promise<boolean> => {
    if (isExecutingRef.current || undoStackRef.current.length === 0) {
      return false;
    }

    isExecutingRef.current = true;
    setIsExecuting(true);

    const actionToUndo = undoStackRef.current[0];
    if (!actionToUndo) {
      isExecutingRef.current = false;
      setIsExecuting(false);
      return false;
    }

    try {
      await actionToUndo.undo();

      setUndoStack((prev) => prev.slice(1));
      setRedoStack((prev) => [actionToUndo, ...prev].slice(0, MAX_HISTORY));
      showFeedback(`Undone: ${actionToUndo.description}`, "undo");
      playSoundEvent("undo_redo", { direction: "undo", pan: -0.25 });
      return true;
    } catch (error) {
      console.error("Failed to execute undo action:", error);
      showFeedback(`Failed to undo: ${actionToUndo.description}`, "undo");
      return false;
    } finally {
      isExecutingRef.current = false;
      setIsExecuting(false);
    }
  }, [showFeedback]);

  const redo = useCallback(async (): Promise<boolean> => {
    if (isExecutingRef.current || redoStackRef.current.length === 0) {
      return false;
    }

    isExecutingRef.current = true;
    setIsExecuting(true);

    const actionToRedo = redoStackRef.current[0];
    if (!actionToRedo) {
      isExecutingRef.current = false;
      setIsExecuting(false);
      return false;
    }

    try {
      await actionToRedo.redo();

      setRedoStack((prev) => prev.slice(1));
      setUndoStack((prev) => [actionToRedo, ...prev].slice(0, MAX_HISTORY));
      showFeedback(`Redone: ${actionToRedo.description}`, "redo");
      playSoundEvent("undo_redo", { direction: "redo", pan: 0.25 });
      return true;
    } catch (error) {
      console.error("Failed to execute redo action:", error);
      showFeedback(`Failed to redo: ${actionToRedo.description}`, "redo");
      return false;
    } finally {
      isExecutingRef.current = false;
      setIsExecuting(false);
    }
  }, [showFeedback]);

  const clearHistory = useCallback(() => {
    if (feedbackTimerRef.current) {
      window.clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
    setUndoStack([]);
    setRedoStack([]);
    setLastFeedback(null);
  }, []);

  useEffect(() => {
    const onAuthChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: string | null }>).detail;
      if (!detail || !("userId" in detail)) return;
      const nextUserId =
        typeof detail.userId === "string" && detail.userId.trim()
          ? detail.userId.trim()
          : null;
      const prevUserId = lastAuthUserIdRef.current;
      if (prevUserId === undefined) {
        lastAuthUserIdRef.current = nextUserId;
        if (
          nextUserId === null ||
          undoStackRef.current.length > 0 ||
          redoStackRef.current.length > 0
        ) {
          clearHistory();
        }
        return;
      }
      if (nextUserId === null || nextUserId !== prevUserId) {
        lastAuthUserIdRef.current = nextUserId;
        clearHistory();
      }
    };
    window.addEventListener("smos:auth-changed", onAuthChanged);
    return () => {
      window.removeEventListener("smos:auth-changed", onAuthChanged);
    };
  }, [clearHistory]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isModifier = event.ctrlKey || event.metaKey;
      if (!isModifier) return;

      const key = event.key.toLowerCase();

      if (document.querySelector('[data-local-undo="true"]')) {
        return;
      }

      if (isInputElement(event.target)) {
        return;
      }

      if (key === "z" && event.shiftKey) {
        if (redoStackRef.current.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        void redo();
      } else if (key === "z") {
        if (undoStackRef.current.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        void undo();
      } else if (key === "y") {
        if (redoStackRef.current.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        void redo();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [undo, redo]);

  const canUndo = undoStack.length > 0;
  const canRedo = redoStack.length > 0;
  const lastAction = undoStack[0] || null;

  const value = useMemo<UndoContextValue>(
    () => ({
      undoStack,
      redoStack,
      canUndo,
      canRedo,
      isExecuting,
      lastAction,
      lastFeedback,
      pushAction,
      undo,
      redo,
      clearHistory,
    }),
    [
      undoStack,
      redoStack,
      canUndo,
      canRedo,
      isExecuting,
      lastAction,
      lastFeedback,
      pushAction,
      undo,
      redo,
      clearHistory,
    ],
  );

  return <UndoContext.Provider value={value}>{children}</UndoContext.Provider>;
}

export function useOptionalUndo(): UndoContextValue | null {
  return useContext(UndoContext);
}

export function useUndo(): UndoContextValue {
  const context = useContext(UndoContext);
  if (!context) {
    throw new Error("useUndo must be used within an UndoProvider");
  }
  return context;
}
