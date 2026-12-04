import { createPortal } from "react-dom";
import { useGuidedNavigation } from "../../hooks/useGuidedNavigation";
import { GuidedCursor } from "./GuidedCursor";
import { NavigationHighlight } from "./NavigationHighlight";

export function GuidedNavigationOverlay() {
  const {
    status,
    mode,
    destination,
    activeSteps,
    currentStepIndex,
    currentStep,
    targetBox,
    cursorPos,
    isClicking,
    reducedMotion,
    statusMessage,
    practiceHintVisible,
    pause,
    resume,
    nextStep,
    prevStep,
    repeat,
    cancel,
    startPractice,
    revealPracticeHint,
  } = useGuidedNavigation();

  if (status === "IDLE" || typeof document === "undefined") {
    return null;
  }

  const isErrorOrDenial =
    status === "PERMISSION_DENIED" ||
    status === "MUTATION_REFUSED" ||
    status === "TARGET_NOT_FOUND" ||
    status === "ABORTED_ELEMENT_REPLACED";

  const showAnimatedCursor =
    !isErrorOrDenial &&
    !reducedMotion &&
    mode !== "practice" &&
    (status === "ACTIVE" || status === "PAUSED" || status === "COMPLETED");

  const overlayContent = (
    <div
      data-testid="guided-navigation-overlay"
      data-tour-status={status}
      data-tour-mode={mode}
      style={{
        position: "fixed",
        inset: 0,
        pointerEvents: "none",
        zIndex: 1200,
      }}
    >
      <GuidedCursor
        x={cursorPos.x}
        y={cursorPos.y}
        isClicking={isClicking}
        visible={showAnimatedCursor}
      />

      {!isErrorOrDenial && destination && currentStep ? (
        <NavigationHighlight
          targetBox={targetBox}
          stepNumber={currentStepIndex + 1}
          totalSteps={Math.max(1, activeSteps.length)}
          instruction={currentStep.instruction}
          destinationName={destination.name}
          fasterTip={destination.fasterTip}
          isCompleted={status === "COMPLETED"}
          isPracticeMode={mode === "practice"}
          practiceHintVisible={practiceHintVisible}
        />
      ) : null}

      <div
        role={isErrorOrDenial ? "alert" : "toolbar"}
        aria-label="Guided navigation controls"
        data-testid="guided-navigation-controls"
        style={{
          position: "fixed",
          bottom: "20px",
          left: "50%",
          transform: "translateX(-50%)",
          pointerEvents: "auto",
          zIndex: 1220,
          display: "flex",
          alignItems: "center",
          gap: "8px",
          flexWrap: "wrap",
          maxWidth: "min(92vw, 760px)",
          padding: "10px 14px",
          borderRadius: "999px",
          background: "var(--pm-glass-strong, var(--bg-surface))",
          border: isErrorOrDenial
            ? "1px solid var(--pm-danger, var(--accent-crimson))"
            : "1px solid var(--pm-border-strong, var(--border-strong))",
          boxShadow: "var(--pm-shadow-float, var(--shadow-md))",
          color: "var(--pm-text, var(--ink-primary))",
        }}
      >
        <span
          style={{
            fontSize: "12px",
            fontWeight: 600,
            color: isErrorOrDenial ? "var(--pm-danger, var(--accent-crimson))" : "var(--pm-text, var(--ink-primary))",
            paddingRight: "4px",
          }}
        >
          {isErrorOrDenial
            ? statusMessage
            : status === "COMPLETED"
              ? `Here is ${destination?.name ?? "your destination"}`
              : `${destination?.name ?? "Guided Tour"} (${currentStepIndex + 1}/${Math.max(1, activeSteps.length)})`}
        </span>

        {!isErrorOrDenial ? (
          <>
            {mode === "show_me" && status === "ACTIVE" ? (
              <button
                type="button"
                className="pm-secondary-button pm-button-small"
                onClick={pause}
              >
                Pause
              </button>
            ) : null}

            {mode === "show_me" && status === "PAUSED" ? (
              <button
                type="button"
                className="pm-primary-button pm-button-small"
                onClick={resume}
              >
                Resume
              </button>
            ) : null}

            {(mode === "step_by_step" || status === "PAUSED") && currentStepIndex > 0 ? (
              <button
                type="button"
                className="pm-secondary-button pm-button-small"
                onClick={prevStep}
              >
                Prev
              </button>
            ) : null}

            {(mode === "step_by_step" || status === "PAUSED") && status !== "COMPLETED" ? (
              <button
                type="button"
                className="pm-primary-button pm-button-small"
                onClick={nextStep}
              >
                Next Step
              </button>
            ) : null}

            {mode === "practice" && status === "ACTIVE" && !practiceHintVisible ? (
              <button
                type="button"
                className="pm-secondary-button pm-button-small"
                onClick={revealPracticeHint}
              >
                Show Hint
              </button>
            ) : null}

            {status === "COMPLETED" ? (
              <>
                <button
                  type="button"
                  className="pm-secondary-button pm-button-small"
                  onClick={repeat}
                >
                  Repeat
                </button>
                <button
                  type="button"
                  className="pm-primary-button pm-button-small"
                  onClick={startPractice}
                >
                  Practice It Yourself
                </button>
              </>
            ) : null}
          </>
        ) : null}

        <button
          type="button"
          className="pm-secondary-button pm-button-small"
          onClick={() => cancel("user")}
        >
          {isErrorOrDenial || status === "COMPLETED" ? "Dismiss (Esc)" : "Stop (Esc)"}
        </button>
      </div>
    </div>
  );

  return createPortal(overlayContent, document.body);
}
