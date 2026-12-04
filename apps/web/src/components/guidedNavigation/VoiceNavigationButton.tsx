import { useCallback, useEffect, useRef, useState } from "react";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionInstanceLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface VoiceNavigationButtonProps {
  onTranscript: (transcript: string, isFinal: boolean) => void;
}

export function VoiceNavigationButton({ onTranscript }: VoiceNavigationButtonProps) {
  const [listening, setListening] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore stop error on unmount
      }
    };
  }, []);

  const handleToggleVoice = useCallback(() => {
    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore stop error
      }
      setListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setNotice(
        "Voice search is not supported in this browser. Type your question in the search box.",
      );
      return;
    }

    try {
      const recognition = new Ctor();
      recognitionRef.current = recognition;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = "en-US";
      setNotice(
        "Listening… Voice recognition runs in your browser; audio is not stored by SupermarketOS.",
      );
      setListening(true);

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        const len = event.results.length;
        if (len === 0) return;
        const latest = event.results[len - 1];
        const text = latest?.[0]?.transcript?.trim() ?? "";
        if (text) {
          onTranscript(text, Boolean(latest?.isFinal));
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        setListening(false);
        setNotice(
          event.error === "not-allowed"
            ? "Microphone permission was denied. You can continue typing your search query."
            : "Voice recognition could not complete. Try typing your search query.",
        );
      };

      recognition.onend = () => {
        setListening(false);
      };

      recognition.start();
    } catch {
      setListening(false);
      setNotice("Voice recognition could not start in this browser.");
    }
  }, [listening, onTranscript]);

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
      <button
        type="button"
        data-testid="guided-voice-button"
        className={`pm-secondary-button pm-button-small${listening ? " is-active" : ""}`}
        aria-pressed={listening}
        aria-label={listening ? "Stop voice navigation" : "Voice search"}
        title="Ask where a setting or tool is by voice"
        onClick={handleToggleVoice}
      >
        <span>{listening ? "Listening… (Stop)" : "Voice Guide"}</span>
      </button>

      {notice ? (
        <small
          data-testid="guided-voice-notice"
          role="status"
          style={{ fontSize: "11.5px", color: "var(--pm-text-muted, var(--ink-muted))" }}
        >
          {notice}
        </small>
      ) : null}
    </div>
  );
}
