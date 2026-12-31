import { Pause, Play } from "lucide-react";
import { m } from "../paraglide/messages.js";
import { IconButton } from "./IconButton";

/**
 * Pause and Resume for the advance timer (decision 251, WCAG 2.2.2). It sits in the
 * presenting bar, first of its controls, so Tab from the slide reaches it.
 */
export function AdvanceButton({ paused, onToggle }: { paused: boolean; onToggle: () => void }) {
  const Icon = paused ? Play : Pause;
  return (
    <IconButton
      label={paused ? m.present_advance_resume() : m.present_advance_pause()}
      className="docwalk-annotate-button docwalk-advance-pause"
      onPress={onToggle}
    >
      <Icon size={18} aria-hidden="true" />
    </IconButton>
  );
}
