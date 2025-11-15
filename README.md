# MIDIccordion

Play your laptop keyboard like an accordion — a small, dependency-free WebAudio synth you can run locally in a browser.

Open `index.html` in any modern browser (Chrome, Edge, Firefox, Safari) to try it.

## What it does

MIDIccordion maps your QWERTY keyboard into a columnar, accordion-like layout and produces polyphonic synth sounds using the Web Audio API. It offers live controls for waveform, filter, envelope, vibrato and delay, supports pointer and keyboard input, and includes a light/dark theme.

## Quick start

No build step required. From the project folder:

```bash
# open the file directly (macOS)
open index.html

# or serve the folder and open http://localhost:8000
python3 -m http.server 8000
```

Note: modern browsers require a user gesture (key press or click) before audio playback is allowed.

## Controls & UI

Top controls:
- Base note label: shows the effective base note (reflects octave and transpose). Default base note = C3 (MIDI 48).
- Octave / Transpose buttons: shift note labels and pitches.
- Reset Settings: restore audio parameter defaults.

Sound controls (live):
- Waveform: `sine | triangle | sawtooth | square` (default: sawtooth)
- Filter cutoff: lowpass cutoff (Hz)
- Filter Q: resonance
- Attack / Release: envelope times (seconds)
- Vibrato rate / depth: LFO frequency (Hz) and depth (semitones)
- Delay time / feedback: wet delay effect
- Volume: master volume

Visual keyboard:
- Keys are shown in columns; the top number row is used as aliases for certain keys. The `1` key is a special alias (one semitone below `q`).
- Active notes are displayed on-screen and announced via ARIA for assistive tech.

## Keyboard mapping (short)

Playable keys are driven by the `mappingChars` array in `main.js` and grouped into columns of three. Number-row aliases exist (`2..0` map to bottom-row keys; `1` is one semitone below `q`).

Pitch calculation example:
```
midi = baseNote + indexInMapping + octaveShift * 12 + transpose
frequency = 440 * 2^((midi - 69) / 12)
```

Only one voice is created per canonical note (aliases share the same canonical mapping).

## Brief audio overview

Per voice: Oscillator -> Lowpass filter -> per-voice gain -> master mix. A vibrato LFO modulates oscillator frequency; a shared DelayNode provides an optional wet effect. Attack/release are implemented using linear ramps for smooth envelopes.

## Accessibility & behavior

- Keys are focusable (`tabindex="0"`) and operable with Space/Enter.
- Active notes are placed inside an ARIA live region for polite announcements.
- `prefers-reduced-motion` is respected; transitions are disabled when requested.

## Compatibility

- Works best in modern desktop browsers. Mobile behavior varies due to touch and audio policies.
- No voice-stealing or voice limit: very high polyphony may increase CPU usage.

## Acknowledgements

Built with the Web Audio API. UI inspired by small synth and music-app interfaces.
