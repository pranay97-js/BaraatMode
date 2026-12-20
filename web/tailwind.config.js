/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        primary: "#7A1F2B",
        "on-primary": "#FFFFFF",
        "primary-deep": "#50141E",
        "on-primary-deep": "#FFFFFF",
        "primary-wine": "#351218",
        "on-primary-wine": "#FDFBF7",
        "primary-container": "#F9EBEB",
        "on-primary-container": "#50141E",
        surface: "#FDFBF7",
        "on-surface": "#1E1B18",
        "surface-container": "#F5EFE5",
        "on-surface-container": "#1E1B18",
        "surface-white": "#FFFFFF",
        "on-surface-white": "#1E1B18",
        "on-surface-variant": "#655D55",
        outline: "#E5DDD1",
        "outline-variant": "#D4C9B8",
        "antique-brass": "#A27A3F",
        marigold: "#D99424",
        success: "#246447",
        "on-success": "#FFFFFF",
        "success-container": "#EAF4ED",
        "on-success-container": "#184731",
        warning: "#945B0A",
        "on-warning": "#FFFFFF",
        "warning-container": "#FFF4DB",
        "on-warning-container": "#663E04",
        error: "#A52D2D",
        "on-error": "#FFFFFF",
        "error-container": "#FCECEA",
        "on-error-container": "#751D1D",
        info: "#315E78",
        "on-info": "#FFFFFF",
        "info-container": "#EDF4F8",
        "on-info-container": "#1F3F52"
      },
      borderRadius: {
        sm: "6px",
        DEFAULT: "8px",
        md: "10px",
        lg: "12px",
        xl: "14px",
        full: "9999px"
      },
      spacing: {
        "gutter-xs": "4px",
        "gutter-sm": "8px",
        "gutter-md": "16px",
        "gutter-lg": "24px",
        "gutter-xl": "32px",
        section: "48px",
        "page-margin": "24px"
      },
      fontFamily: {
        display: ['"Cormorant Garamond"', "Georgia", "serif"],
        headline: ['"Cormorant Garamond"', "Georgia", "serif"],
        title: ['"Manrope"', "system-ui", "sans-serif"],
        body: ['"Manrope"', "system-ui", "sans-serif"],
        label: ['"Manrope"', "system-ui", "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "monospace"]
      },
      fontSize: {
        "display-lg": ["48px", { lineHeight: "54px", letterSpacing: "-0.5px", fontWeight: "600" }],
        "display-lg-mobile": ["32px", { lineHeight: "38px", letterSpacing: "-0.25px", fontWeight: "600" }],
        "display-md": ["36px", { lineHeight: "42px", letterSpacing: "-0.25px", fontWeight: "600" }],
        "display-md-mobile": ["28px", { lineHeight: "34px", letterSpacing: "-0.2px", fontWeight: "600" }],
        "headline-lg": ["30px", { lineHeight: "36px", letterSpacing: "-0.15px", fontWeight: "600" }],
        "headline-md": ["24px", { lineHeight: "30px", letterSpacing: "0px", fontWeight: "600" }],
        "title-lg": ["20px", { lineHeight: "28px", letterSpacing: "-0.1px", fontWeight: "600" }],
        "title-md": ["16px", { lineHeight: "24px", letterSpacing: "0px", fontWeight: "600" }],
        "title-sm": ["14px", { lineHeight: "20px", letterSpacing: "0.1px", fontWeight: "600" }],
        "body-lg": ["16px", { lineHeight: "24px", letterSpacing: "0px", fontWeight: "400" }],
        "body-md": ["14px", { lineHeight: "20px", letterSpacing: "0px", fontWeight: "400" }],
        "label-lg": ["14px", { lineHeight: "20px", letterSpacing: "0.1px", fontWeight: "600" }],
        "label-md": ["12px", { lineHeight: "16px", letterSpacing: "0.3px", fontWeight: "600" }],
        "label-sm": ["12px", { lineHeight: "14px", letterSpacing: "0.5px", fontWeight: "600" }],
        "mono-lg": ["28px", { lineHeight: "34px", letterSpacing: "-0.5px", fontWeight: "600" }],
        "mono-md": ["15px", { lineHeight: "20px", letterSpacing: "0px", fontWeight: "500" }],
        "mono-sm": ["12px", { lineHeight: "16px", letterSpacing: "0.2px", fontWeight: "500" }]
      },
      transitionDuration: {
        "button-press": "90ms",
        "hover-transition": "140ms",
        "drawer-enter": "250ms",
        "floorplan-update": "360ms",
        "invitation-unfold": "750ms"
      },
      transitionTimingFunction: {
        "button-press": "ease-out",
        "hover-transition": "ease-out",
        "drawer-enter": "cubic-bezier(0.2, 0, 0, 1)",
        "floorplan-update": "cubic-bezier(0.2, 0, 0, 1)",
        "invitation-unfold": "cubic-bezier(0.22, 1, 0.36, 1)"
      }
    }
  },
  plugins: []
};
