// The composer's microphone: on, Claude Code's voice mode records (the daemon holds Space for it); off, the
// words go into the composer at the cursor. Esc while it records drops them. What Claude Code shows on the
// row above its prompt box tells how far it is (see shared/voice.mts). Shown only with Settings > Voice
// dictation on; off (greyed, with the reason) when this Claude Code or its login cannot dictate.
import { Hint } from "@/components/ui/tooltip";
import { onDraw, screen } from "@/lib/terms";
import { Loader2, Mic } from "lucide-react";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceCheck } from "../../../../shared/protocol";
import { insertAt, readVoice, voiceProblem } from "../../../../shared/voice.mts";

type Phase = "off" | "starting" | "listening" | "finishing";

/** Claude Code shows "listening…" about 0.6 s after Space starts repeating, up to 2 s more without a network. */
const START_MS = 4000;

export function VoiceButton({
  id,
  voice,
  running,
  disabled,
  input,
  setText,
}: {
  id: string;
  /** Its claude process started with voice dictation. */
  voice: boolean;
  running: boolean;
  /** A dialog takes Claude Code's prompt box: Space would answer it. */
  disabled: boolean;
  input: React.RefObject<HTMLTextAreaElement | null>;
  setText: (text: string) => void;
}) {
  const onText = (t: string): void => {
    const el = input.current;
    if (!el) return;
    const r = insertAt(el.value, el.selectionStart, el.selectionEnd, t);
    setText(r.value);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(r.caret, r.caret);
    });
  };
  // Asked again when the session restarts and when the composer gets the focus (back from Settings).
  const [check, setCheck] = useState<VoiceCheck | null>(null);
  const recheck = useCallback(() => {
    window.larp.voiceCheck(id).then(setCheck, () => setCheck(null));
  }, [id]);
  useEffect(recheck, [recheck, voice, running]);
  useEffect(() => {
    const el = input.current;
    el?.addEventListener("focus", recheck);
    return () => el?.removeEventListener("focus", recheck);
  }, [input, recheck]);
  const [phase, setPhase] = useState<Phase>("off");
  const [words, setWords] = useState("");
  const [error, setError] = useState<string | null>(null);
  const phaseRef = useRef<Phase>("off");
  // The click that ends the press which started the recording is not a second toggle.
  const pressed = useRef(false);
  // finish() runs from screen and key listeners made earlier: they must reach the composer as it is now.
  const textRef = useRef(onText);
  textRef.current = onText;
  const set = (p: Phase): void => {
    phaseRef.current = p;
    setPhase(p);
  };

  // The row above Claude Code's prompt box before recording: anything else there later is about the recording.
  // The same for a message about the microphone (ALSA's lines stay on screen until Claude Code draws them over).
  const noteBefore = useRef<string | null>(null);
  const problemBefore = useRef<string | null>(null);

  /** `ended`: Claude Code ended the recording itself. */
  const finish = async (keep: boolean, ended = false): Promise<void> => {
    if (phaseRef.current === "off" || phaseRef.current === "finishing") return;
    set("finishing");
    try {
      const r = await window.larp.voice(id, keep ? "stop" : "cancel");
      // What was typed into Claude Code's prompt before, when it could not go back there: kept here instead.
      if (r.draft) textRef.current(r.draft);
      if (keep && r.text) textRef.current(r.text);
      if (keep && r.text === null) setError("Could not read the words from Claude Code");
      else if (ended && !r.text) {
        // Its reason ("Voice input is failing repeatedly …") comes a moment after the recording ends.
        const lines = screen(id);
        const note = readVoice(lines).note;
        setError(voiceProblem(lines) ?? (note && note !== noteBefore.current ? note : "Claude Code ended the recording without words"));
      }
    } catch (e) {
      setError((e as Error).message);
    }
    setWords("");
    set("off");
  };

  const begin = async (): Promise<void> => {
    setError(null);
    setWords("");
    const before = readVoice(screen(id)).note;
    noteBefore.current = before;
    problemBefore.current = voiceProblem(screen(id));
    set("starting");
    try {
      await window.larp.voice(id, "start");
    } catch (e) {
      setError((e as Error).message);
      set("off");
      return;
    }
    // Claude Code may refuse (no microphone, not signed in to claude.ai): it says so on that row.
    window.setTimeout(() => {
      if (phaseRef.current !== "starting") return;
      const lines = screen(id);
      const note = readVoice(lines).note;
      setError(voiceProblem(lines) ?? (note && note !== before ? note : "Claude Code did not start recording"));
      void finish(false);
    }, START_MS);
  };

  // Follow Claude Code's screen while on: the words so far, and an end it decided itself (a lost microphone:
  // "Voice input is failing repeatedly and has been paused."). Then the words go in as if the button went off.
  useEffect(() => {
    if (phase !== "starting" && phase !== "listening") return;
    const read = (): void => {
      const lines = screen(id);
      const v = readVoice(lines);
      const problem = voiceProblem(lines);
      if (problem && problem !== problemBefore.current && v.state !== "listening") {
        // No microphone: Claude Code prints the audio library's error and never shows "listening…".
        setError(problem);
        void finish(false);
      } else if (v.state === "listening") {
        if (phaseRef.current === "starting") set("listening");
        setWords(v.words ?? "");
      } else if (phaseRef.current === "listening") void finish(true, true);
    };
    read();
    return onDraw(id, read);
  }, [id, phase]);

  // Esc drops the words; it goes no further, so it does not stop Claude's turn.
  useEffect(() => {
    if (phase !== "starting" && phase !== "listening") return;
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      void finish(false);
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [phase]);

  // The daemon lets go of Space when this stops (window closed or reloaded).
  useEffect(() => {
    if (phase !== "starting" && phase !== "listening") return;
    const t = window.setInterval(() => void window.larp.voice(id, "keep").catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [id, phase]);

  // The composer goes away while recording (the session closed).
  useEffect(
    () => () =>
      void ((phaseRef.current === "starting" || phaseRef.current === "listening") &&
        window.larp.voice(id, "cancel").catch(() => {})),
    [id],
  );

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 6000);
    return () => clearTimeout(t);
  }, [error]);

  const on = phase === "starting" || phase === "listening";
  // The app's own Reduce motion (Settings → Appearance), not only the desktop's: the mic keeps still.
  const still = !!useReducedMotionConfig();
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
            // An error is read whole; the words so far show their end on one line.
            error ? "w-max border-destructive/50 bg-surface text-fg-2" : "truncate border-line bg-surface text-fg-2",
          ].join(" ")}
          style={{ direction: words && !error ? "rtl" : undefined }}
        >
          {/* The end of a long text is the part that moves: cut at the start. */}
          <bdi>{error ?? (phase === "starting" ? "Starting …" : words || "Listening …")}</bdi>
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
            else if (on) void finish(true);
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
            <Loader2 size={14} className={still ? undefined : "animate-spin"} />
          ) : (
            <Mic size={15} className={phase === "listening" && !still ? "animate-pulse" : undefined} />
          )}
        </button>
      </Hint>
    </div>
  );
}
