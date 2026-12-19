// The composer's microphone: records here, and the local whisper.cpp turns it into words at the cursor.
// Esc while it records drops them. Shown only with Settings > Voice dictation on; greyed with the reason when
// ffmpeg, whisper.cpp or its model is missing.
import { Hint } from "@/components/ui/tooltip";
import { Loader2, Mic } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceCheck } from "../../../../shared/protocol";
import { insertAt } from "../../../../shared/voice.mts";

type Phase = "off" | "starting" | "listening" | "finishing";
type Input = React.RefObject<HTMLTextAreaElement | null>;

function putWords(input: Input, setText: (text: string) => void, words: string): void {
  const el = input.current;
  if (!el) return;
  const r = insertAt(el.value, el.selectionStart, el.selectionEnd, words);
  setText(r.value);
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(r.caret, r.caret);
  });
}

function VoiceControl({ check, disabled, phase, error, begin, finish }: {
  check: VoiceCheck | null;
  disabled: boolean;
  phase: Phase;
  error: string | null;
  begin: () => Promise<void>;
  finish: () => Promise<void>;
}) {
  // The click that ends the press which started the recording is not a second toggle.
  const pressed = useRef(false);
  const on = phase === "starting" || phase === "listening";
  if (!check?.show && !on) return null;
  const reason = on ? null : (check?.reason ?? null);
  const label = on
    ? "Stop dictation (Esc drops the words)"
    : phase === "finishing"
      ? "Reading the words …"
      : (reason ?? "Dictate");
  return (
    <div className="relative">
      <AnimatePresence>
      {(on || error) && (
        <motion.div
          key="voice"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 4 }}
          transition={{ duration: 0.15, ease: [0.2, 0, 0, 1] }}
          className={[
            "pointer-events-none absolute right-0 bottom-full mb-2 max-w-[420px] rounded-lg border px-2.5 py-1 text-[12px] shadow-[var(--shadow-lift)]",
            error ? "w-max border-destructive/50 bg-surface text-fg-2" : "border-line bg-surface text-fg-2",
          ].join(" ")}
        >
          {error ?? (phase === "starting" ? "Starting …" : "Listening …")}
        </motion.div>
      )}
      </AnimatePresence>
      {/* Only why the mic is unavailable: the mic itself says what it does. */}
      <Hint label={reason}>
        <button
          // Recording starts on the press, about 0.1 s before a click: words said at once are in.
          onPointerDown={(e) => {
            pressed.current = false;
            if (e.button !== 0 || phase !== "off" || reason || disabled) return;
            pressed.current = true;
            void begin();
          }}
          onClick={() => {
            if (pressed.current) pressed.current = false;
            else if (on) void finish();
            else if (phase === "off" && !reason) void begin();
          }}
          disabled={(disabled && !on) || phase === "finishing"}
          // Not `disabled`: a disabled button gets no pointer events, so the tooltip with the reason would not show.
          aria-disabled={!!reason || undefined}
          aria-label={label}
          aria-pressed={on}
          className={[
            "grid size-8 place-items-center rounded-xl transition-colors disabled:opacity-40",
            on
              ? "bg-destructive text-white"
              : reason
                ? "cursor-default text-fg-3 opacity-40"
                : "text-fg-3 hover:bg-surface hover:text-fg",
          ].join(" ")}
        >
          {phase === "finishing" ? (
            <Loader2 size={14} className="animate-spin motion-app" />
          ) : (
            <Mic size={15} className={phase === "listening" ? "animate-pulse motion-app" : undefined} />
          )}
        </button>
      </Hint>
    </div>
  );
}

const RECORDING_TYPE = "audio/webm;codecs=opus";
const LIMIT_MS = 120_000;

type LocalRecording = {
  id: string;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  result?: Promise<Blob | null>;
  timer?: number;
};

function release(recording: LocalRecording): void {
  clearTimeout(recording.timer);
  if (recording.recorder && recording.recorder.state !== "inactive") recording.recorder.stop();
  recording.stream?.getTracks().forEach((track) => track.stop());
}

/** The local mic writes to the same draft as typing and stays independent of the active turn. */
export function LocalVoiceButton({ disabled, input, setText }: {
  disabled: boolean;
  input: Input;
  setText: (text: string) => void;
}) {
  const [check, setCheck] = useState<VoiceCheck | null>(null);
  const [phase, setPhase] = useState<Phase>("off");
  const [error, setError] = useState<string | null>(null);
  const current = useRef<LocalRecording | null>(null);
  const insert = useRef((words: string) => putWords(input, setText, words));
  insert.current = (words: string) => putWords(input, setText, words);

  const cancel = useCallback((): void => {
    const recording = current.current;
    if (!recording) return;
    current.current = null;
    release(recording);
    window.larp.cancelLocalVoice(recording.id);
  }, []);

  useEffect(() => {
    let alive = true;
    const recheck = (): void => {
      void window.larp.localVoiceCheck().then((next) => {
        if (!alive) return;
        const status = next.show && (!navigator.mediaDevices || !window.MediaRecorder?.isTypeSupported(RECORDING_TYPE))
          ? { ...next, reason: "Microphone recording is not supported on this desktop." }
          : next;
        setCheck(status);
        if (!status.show || status.reason) {
          cancel();
          setPhase("off");
        }
      }, () => {
        if (alive) setCheck(null);
      });
    };
    recheck();
    const el = input.current;
    el?.addEventListener("focus", recheck);
    window.addEventListener("voice-settings-changed", recheck);
    return () => {
      alive = false;
      el?.removeEventListener("focus", recheck);
      window.removeEventListener("voice-settings-changed", recheck);
    };
  }, [cancel, input]);

  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    if (phase === "off") return;
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
      setPhase("off");
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [cancel, phase]);
  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 6000);
    return () => clearTimeout(t);
  }, [error]);

  const finish = async (): Promise<void> => {
    const recording = current.current;
    if (!recording) return;
    if (!recording.result) {
      cancel();
      setPhase("off");
      return;
    }
    const result = recording.result;
    recording.result = undefined;
    setPhase("finishing");
    release(recording);
    try {
      const audio = await result;
      if (current.current !== recording) return;
      if (!audio?.size) throw new Error("The microphone produced no recording.");
      const bytes = new Uint8Array(await audio.arrayBuffer());
      if (current.current !== recording) return;
      const words = await window.larp.transcribeLocalVoice(recording.id, bytes);
      if (current.current !== recording) return;
      if (words) insert.current(words);
      else setError("No words heard.");
    } catch (e) {
      if (current.current === recording) setError((e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, ""));
    } finally {
      if (current.current === recording) {
        current.current = null;
        setPhase("off");
      }
    }
  };

  const begin = async (): Promise<void> => {
    if (current.current) return;
    const recording: LocalRecording = { id: crypto.randomUUID() };
    current.current = recording;
    setError(null);
    setPhase("starting");
    try {
      await window.larp.beginLocalVoiceCapture(recording.id);
      if (current.current !== recording) {
        window.larp.endLocalVoiceCapture(recording.id);
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).finally(() => window.larp.endLocalVoiceCapture(recording.id));
      recording.stream = stream;
      if (current.current !== recording) {
        release(recording);
        return;
      }
      const recorder = new MediaRecorder(stream, { mimeType: RECORDING_TYPE });
      recording.recorder = recorder;
      recording.result = new Promise((resolve) => {
        const chunks: Blob[] = [];
        recorder.addEventListener("dataavailable", (event) => {
          if (event.data.size) chunks.push(event.data);
        });
        recorder.addEventListener("stop", () => resolve(new Blob(chunks, { type: RECORDING_TYPE })), { once: true });
        recorder.addEventListener("error", () => resolve(null), { once: true });
      });
      // If the device is unplugged, bring the UI back and use any audio already recorded.
      recorder.addEventListener("stop", () => {
        if (current.current === recording && recording.result) void finish();
      }, { once: true });
      recorder.start();
      recording.timer = window.setTimeout(() => void finish(), LIMIT_MS);
      setPhase("listening");
    } catch (e) {
      if (current.current !== recording) return;
      cancel();
      const reason = (e as Error).name === "NotAllowedError" ? "Microphone access was denied." : (e as Error).message;
      setError(reason);
      setPhase("off");
    }
  };

  return <VoiceControl check={check} disabled={disabled} phase={phase} error={error} begin={begin} finish={finish} />;
}
