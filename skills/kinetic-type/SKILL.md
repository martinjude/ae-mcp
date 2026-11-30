---
name: kinetic-type
description: Kinetic typography in After Effects - text reveals per character/word/line, cascades on the beat, word-by-word sentences, swaps and match cuts between words, masks and slot reveals, tracking and scale emphasis. Use for titles, lyric/quote videos, typographic sequences and any "make the text move" request.
---

# Kinetic type

## Read the brief first
- Tempo: with a BPM in the brief, 1 beat = 60/BPM s. Put word entrances ON beats, emphasis on downbeats (every 4th beat).
- Style words → motion: "energetic" = short (6-10 frames), overshoot, big offsets; "elegant" = long (16-30 frames),
  ease-out-expo, small offsets, blur; "playful" = elastic, rotation, scale pops.

## Building blocks
- Per-character reveals: `text_animator {preset: "cascade_in" | "blur_in" | "word_by_word" | "random_fade" | "tracking_expand" | "scale_up"}`,
  `reverse: true` for exits. `based_on: "characters" | "words" | "lines"`.
- Custom animator: `text_animator {properties: {position: [0, 60], opacity: 0, blur: 20}, based_on: "characters", offset, easing}`.
- Whole layer moves: `quick_animate {animation: "slide_in" | "pop_in" | "fade_in"…}`.
- Match timing to frames: entrances 8-14 frames, cascade spread 6-12 frames total for short words.

## Sentences word by word
1. One text layer per phrase (not one per word) unless words move independently in space.
2. `text_animator {preset: "word_by_word", start_time, duration}` with duration = number of words × beat.
3. For a beat-locked sequence, add composition markers on beats (`add_marker`) so the user sees the grid.

## Word swaps / match cuts
- Out of word A accelerates (ease in, end at full speed), word B enters already moving in the same direction and
  decelerates (ease out). Cut on the frame where A leaves; B starts one frame into its entrance.
- With AECrack installed, its transitions (track-swap, word-push, elastic-swap, slot-machine...) do this in one call (aecrack skill).

## Masks and slot reveals
- Text rising from a line: shape or rectangle mask on the text layer (or a track matte solid) at the baseline;
  animate position from +100 % of the cap height to 0 with ease-out.
- Slot machine: tracking + vertical offset per character with random order (`text_animator` `randomize: true`).

## Emphasis
- One word bigger/colored: separate it onto its own layer, or a second animator with a range selector on that word (`start`/`end` in characters).
- Tracking breathe on holds: `text_animator {properties: {tracking: 20}}` over the hold with ease in/out.

## Polish
- Motion blur on for text layers and the comp (`set_layer {motion_blur: true}`, `set_composition {motion_blur: true}`).
- Keep text on whole pixels at rest (position values without decimals) to stay crisp.
- Trim each layer to when it's visible (`layer_operation trim_to_visible`).
- capture_frame frames: 6 over the sequence; check readability: every word must hold still long enough to read (≥ 0.4 s per short word).
