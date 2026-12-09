import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          red: "#E11D24",
          "red-bright": "#ED1C24",
          "red-hover": "#C4161D",
          "red-deep": "#9E1117",
          "red-tint": "#FEF2F2",
          navy: "#0F2440",
          "navy-light": "#1B365D",
          "navy-surface": "#F0F4F9",
          gold: "#C69B4B",
          "gold-muted": "#A88035",
          "gold-tint": "#FBF7EE",
          line: "#06C755",
          "line-hover": "#05B04C",
        },
        surface: {
          white: "#FFFFFF",
          canvas: "#F7F7F8",
          muted: "#EFEFF1",
          obsidian: "#111318",
          graphite: "#1A1D24",
          charcoal: "#262A34",
        },
        ink: {
          primary: "#111318",
          secondary: "#474D59",
          muted: "#6B7280",
          inverse: "#F8F9FA",
          "inverse-muted": "#B8C0CC",
        },
        line: {
          subtle: "#E5E7EB",
          strong: "#D1D5DB",
          dark: "#2A2F3A",
        },
      },
      fontFamily: {
        heading: ["var(--font-kanit)", "sans-serif"],
        body: ["var(--font-noto-sans-thai)", "sans-serif"],
        numeric: ["var(--font-inter)", "var(--font-noto-sans-thai)", "sans-serif"],
      },
      boxShadow: {
        card: "0 1px 2px rgba(17, 19, 24, 0.04), 0 6px 20px rgba(17, 19, 24, 0.06)",
        "card-hover": "0 4px 12px rgba(17, 19, 24, 0.08), 0 16px 36px rgba(17, 19, 24, 0.12)",
        sticky: "0 -4px 20px rgba(17, 19, 24, 0.08)",
        nav: "0 1px 0 rgba(17, 19, 24, 0.06), 0 4px 16px rgba(17, 19, 24, 0.04)",
      },
      transitionTimingFunction: {
        "expo-out": "cubic-bezier(0.16, 1, 0.3, 1)",
      },
    },
  },
  plugins: [],
};

export default config;
