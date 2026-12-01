/**
 * FastArt Standard Minimal Monotone Design System Constants
 * 
 * Single source of truth for all colors, dimensions, typography,
 * radii, spacing, and surface elevations across Mobile & Desktop.
 */

export const THEME_COLORS = {
  // --- Surface & Elevation Hierarchy (CapCut Monotonic Dark Studio) ---
  background: "#000000",       // Pure black CapCut mobile canvas & timeline backdrop
  surface: "#0F0F11",          // Header, player bar, bottom dock, inset panels
  cardBackground: "#17171A",   // Timeline clips base, modal sheets, project cards
  card: "#17171A",             // Shorthand alias for cardBackground
  cardElevated: "#202024",     // Context menus, floating popovers, active pills
  surfaceElevated: "#202024",  // Shorthand alias for cardElevated
  cardHover: "#2A2A2E",        // Hover / pressed feedback state

  // --- Borders & Dividers ---
  border: "#222226",           // Standard 1px crisp neutral divider
  borderLight: "#303036",      // Highlight border for modals & popovers
  borderSubtle: "rgba(255, 255, 255, 0.08)", // Inner card lines & timeline clip separation
  borderGlow: "rgba(255, 255, 255, 0.25)",   // Crisp white focus ring for selected tools

  // --- Monotonic High-Contrast Primary & Accent Palette ---
  primary: "#FFFFFF",          // Export button, New Project CTA, primary actions
  primaryDark: "#E4E4E7",      // Subtle pressed state for white primary buttons
  primaryText: "#000000",      // Crisp black ink on white primary buttons
  primaryHover: "#F4F4F5",

  accent: "#FFFFFF",           // Active tab, active tool, playhead scrub handle, keyframe diamond
  accentHover: "#E4E4E7",
  accentGlow: "rgba(255, 255, 255, 0.09)",   // Active chip background tint
  cyan: "#FFFFFF",             // Monotonic alias (legacy callers stay clean white)
  cyanBg: "rgba(255, 255, 255, 0.08)",
  cyanBorder: "rgba(255, 255, 255, 0.22)",

  // --- Typography Colors (Neutral Grayscale) ---
  textPrimary: "#FFFFFF",      // 100% white for titles, active buttons, active icons
  textSecondary: "#8E8E93",    // Neutral gray for tool labels, subtitles, timecode duration
  textMuted: "#636366",        // Muted gray for timestamps, placeholder copy, inactive icons
  textDisabled: "#3A3A3C",     // Dark gray for inactive/disabled states

  // --- Status & Utility Colors ---
  danger: "#EF4444",           // Delete clip, delete project
  error: "#EF4444",            // Shorthand alias for danger
  dangerBg: "rgba(239, 68, 68, 0.10)",
  success: "#22C55E",          // Export complete, download confirmation
  successBg: "rgba(34, 197, 94, 0.12)",
  warning: "#F59E0B",
  proGold: "#FBBF24",

  // --- CapCut Monotonic Track & Clip Theme ---
  timelineTrackBg: "#000000",
  timelineClipBg: "#1F2229",
  timelineClipBorder: "rgba(255, 255, 255, 0.14)",
  timelineHandle: "#FFFFFF",
  timelineRulerMark: "#3A3A3C",

  // Muted Desaturated Clip Types
  clipVideoBg: "#1E242E",      // Deep Charcoal Navy (Main Video Track)
  clipVideoBorder: "rgba(255, 255, 255, 0.22)",
  clipPhotoBg: "#1B262B",      // Muted Slate Teal (Photo/Image Track)
  clipPhotoBorder: "rgba(255, 255, 255, 0.22)",
  clipTextBg: "#2E2220",       // Muted Warm Umber (Text Track)
  clipTextBorder: "#A16255",
  clipAudioBg: "#1B2B24",      // Muted Deep Sage (Audio Track)
  clipAudioBorder: "#4A8C6F",
  clipEffectBg: "#272133",     // Muted Deep Plum (Effects Track)
  clipEffectBorder: "#8369B8",
  clipStickerBg: "#2C261C",    // Muted Warm Bronze (Sticker Track)
  clipStickerBorder: "#A68A56",
  clipCaptionBg: "#25262B",    // Neutral Graphite (Caption Track)
  clipCaptionBorder: "#71717A",

  // CapCut Studio Surfaces
  capcutHeaderBg: "#0F0F11",
  capcutSidebarBg: "#0A0A0C",
  capcutPanelBg: "#0F0F11",
  capcutSurfaceInset: "#17171A",
  capcutBorder: "#222226",
  capcutBorderLight: "#303036",
  capcutTabActive: "#202024",
  capcutTeal: "#FFFFFF",
  capcutPlayhead: "#FFFFFF",
} as const;

export const DESIGN_CONSTANTS = {
  // --- Standard Layout Dimensions ---
  DIMENSIONS: {
    // Header & Navigation
    headerHeight: 48,
    navButtonSize: 32,

    // Video Player & Controls
    playerControlBarHeight: 38,
    playerControlBarCompactHeight: 36,
    playButtonSize: 32,
    stepButtonSize: 28,
    utilityButtonSize: 28,

    // Timeline
    timelineHeaderHeight: 32,
    trackRowHeight: 44,
    timelineZoomMin: 20,
    timelineZoomMax: 1000,
    timelineZoomDefault: 60,

    // Bottom Docks & Sidebars
    mobileDockHeight: 70,
    mobileToolBtnWidth: 62,
    mobileToolBtnHeight: 56,
    desktopSidebarWidth: 62,
    desktopToolBtnWidth: 52,
    desktopToolBtnHeight: 44,

    // Tool Sheets & Modals
    mobileInlineSheetHeight: 300,
    modalMaxHeightMobile: "82%",
    modalMaxHeightDesktop: "76%",

    // Touch Targets & Swatches
    touchTargetMin: 44,
    touchTargetMicro: 28,
    colorSwatchSize: 28,
    colorSwatchRadius: 14,
    colorSwatchMargin: 8,
  },

  // --- Typography Scale (Standard Legibility) ---
  TYPOGRAPHY: {
    fontFamily: "System",
    sizes: {
      micro: 9.5,    // Bottom dock labels, desktop sidebar labels, status badges
      subtext: 10,   // Timestamps, hint copy, aspect ratio details
      label: 11,     // Tab bar buttons, timecode numbers, section headers
      body: 12,      // Subtitles, card secondary descriptions
      input: 12.5,   // Text inputs, search fields, button copy
      title: 13.5,   // Modal titles, project card names, panel headers
      heading: 15,   // Screen headers, section main titles
      display: 24,   // FastArt logo, hero titles
    },
    weights: {
      regular: "400" as const,
      medium: "500" as const,
      semibold: "600" as const,
      bold: "700" as const,
      extrabold: "800" as const,
    },
    letterSpacing: {
      tight: -0.3,
      normal: 0,
      wide: 0.2,
      wider: 0.5,
      widest: 1.0,
    },
  },

  // --- Spacing Scale ---
  SPACING: {
    xs: 4,     // Micro-gap inside badges and icon clusters
    sm: 6,     // Spacing between icons and text
    md: 8,     // Standard card gap, button cluster gap
    base: 12,  // Standard panel padding
    lg: 16,    // Modal horizontal padding
    xl: 20,    // Page container margins
    xxl: 28,   // Desktop studio wrapper gutter
  },

  // --- Border Radii ---
  RADII: {
    xs: 4,     // Small badges, micro-pills
    sm: 6,     // Preset chips, subtle inputs
    md: 8,     // Standard cards, header buttons, inputs
    lg: 14,    // Modal sheet top corners, hero cards
    xl: 20,    // Floating toast notifications
    full: 9999,// Circular play buttons, color swatches
  },

  // --- Z-Index Layering ---
  Z_INDEX: {
    base: 0,
    canvas: 5,
    overlayHandles: 20,
    controlsBar: 30,
    timelineResizeGrip: 40,
    header: 50,
    bottomDock: 60,
    modalInline: 70,
    modalPopup: 100,
    toast: 9999,
  },

  // --- Standard Iconography System ---
  ICONS: {
    family: "Ionicons", // Primary standard icon library
    sizes: {
      micro: 11,    // Stepper indicators, badge icons, inline sub-icons
      inline: 13,   // Buttons with text, search bar icons, format pills
      nav: 16,      // Header back/close/undo/redo, modal dismiss buttons
      control: 16,  // Player control bar buttons (grid, keyframe, fullscreen)
      playCenter: 18, // Center play/pause icon
      tool: 20,     // Bottom dock tools, desktop sidebar items
      display: 24,  // Empty state hero icons, media picker icons
    },
    colors: {
      active: "#FFFFFF",
      inactive: "#8E8E93",
      muted: "#636366",
      primaryOnWhite: "#000000",
      cyan: "#FFFFFF",
      danger: "#EF4444",
      success: "#22C55E",
    },
  },

  // --- Predefined Shadow Profiles ---
  SHADOWS: {
    card: {
      shadowColor: "#000000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
      elevation: 3,
    },
    primaryBtn: {
      shadowColor: "#000000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.3,
      shadowRadius: 5,
      elevation: 4,
    },
    glowAccent: {
      shadowColor: "#FFFFFF",
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.2,
      shadowRadius: 6,
      elevation: 4,
    },
  },
} as const;

export default {
  colors: THEME_COLORS,
  ...DESIGN_CONSTANTS,
};
