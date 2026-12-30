import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        // The one accent: a muted ink blue for primary actions, selection and focus.
        // Everything else is warm neutral (stone); red and amber are kept for urgency.
        ink: {
          50: "#f3f6f9",
          100: "#e3eaf2",
          200: "#c6d4e4",
          300: "#9fb5cf",
          400: "#7090b5",
          500: "#50719a",
          600: "#3e5b80",
          700: "#344b69",
          800: "#2d3f57",
          900: "#283649",
          950: "#1a2230",
        },
      },
    },
  },
  plugins: [],
};
export default config;
