import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#090b10",
        surface: "#11151e",
        surfaceAlt: "#171c28",
        border: "#232a3a",
        accent: "#10b981",
        accentMuted: "#064e3b",
        danger: "#ef4444",
        warning: "#f59e0b",
      },
    },
  },
  plugins: [],
};

export default config;
