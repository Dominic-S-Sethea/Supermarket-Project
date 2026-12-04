import type { FontPresetId } from "../theme/ThemeProvider";

const loadedPresets = new Set<string>(["dm-sans", "times-new-roman"]);

/**
 * Lazy-load non-default @fontsource font weights when a user switches
 * away from the bundled Warm Editorial (DM Sans + JetBrains Mono) preset.
 */
export async function loadFontPreset(preset: FontPresetId): Promise<void> {
  if (loadedPresets.has(preset)) {
    return;
  }
  loadedPresets.add(preset);

  switch (preset) {
    case "poppins":
      await Promise.all([
        import("@fontsource/poppins/400.css"),
        import("@fontsource/poppins/500.css"),
        import("@fontsource/poppins/600.css"),
        import("@fontsource/poppins/700.css"),
      ]);
      break;
    case "montserrat":
      await Promise.all([
        import("@fontsource/montserrat/300.css"),
        import("@fontsource/montserrat/400.css"),
        import("@fontsource/montserrat/500.css"),
        import("@fontsource/montserrat/600.css"),
        import("@fontsource/montserrat/700.css"),
        import("@fontsource/montserrat/800.css"),
      ]);
      break;
    case "roboto":
      await Promise.all([
        import("@fontsource/roboto/400.css"),
        import("@fontsource/roboto/500.css"),
        import("@fontsource/roboto/700.css"),
      ]);
      break;
    case "jakarta-space":
      await Promise.all([
        import("@fontsource/plus-jakarta-sans/400.css"),
        import("@fontsource/plus-jakarta-sans/500.css"),
        import("@fontsource/plus-jakarta-sans/600.css"),
        import("@fontsource/plus-jakarta-sans/700.css"),
        import("@fontsource/plus-jakarta-sans/800.css"),
        import("@fontsource/space-grotesk/500.css"),
        import("@fontsource/space-grotesk/600.css"),
        import("@fontsource/space-grotesk/700.css"),
      ]);
      break;
    case "outfit-jakarta":
      await Promise.all([
        import("@fontsource/outfit/400.css"),
        import("@fontsource/outfit/500.css"),
        import("@fontsource/outfit/600.css"),
        import("@fontsource/outfit/700.css"),
        import("@fontsource/outfit/800.css"),
        import("@fontsource/plus-jakarta-sans/400.css"),
        import("@fontsource/plus-jakarta-sans/500.css"),
        import("@fontsource/plus-jakarta-sans/600.css"),
        import("@fontsource/plus-jakarta-sans/700.css"),
        import("@fontsource/plus-jakarta-sans/800.css"),
      ]);
      break;
    case "inter-mono":
      await Promise.all([
        import("@fontsource/inter/400.css"),
        import("@fontsource/inter/500.css"),
        import("@fontsource/inter/600.css"),
        import("@fontsource/inter/700.css"),
      ]);
      break;
    case "syne-jakarta":
      await Promise.all([
        import("@fontsource/syne/600.css"),
        import("@fontsource/syne/700.css"),
        import("@fontsource/syne/800.css"),
        import("@fontsource/plus-jakarta-sans/400.css"),
        import("@fontsource/plus-jakarta-sans/500.css"),
        import("@fontsource/plus-jakarta-sans/600.css"),
        import("@fontsource/plus-jakarta-sans/700.css"),
        import("@fontsource/plus-jakarta-sans/800.css"),
      ]);
      break;
    case "jetbrains-tech":
      await Promise.all([
        import("@fontsource/space-grotesk/500.css"),
        import("@fontsource/space-grotesk/600.css"),
        import("@fontsource/space-grotesk/700.css"),
      ]);
      break;
    default:
      break;
  }
}
