import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      keyframes: {
        pulse2: { "0%,100%": { opacity: "1" }, "50%": { opacity: "0.4" } },
        scan: { "0%": { transform: "translateY(0)" }, "100%": { transform: "translateY(100%)" } },
      },
      animation: {
        pulse2: "pulse2 1.4s ease-in-out infinite",
        scan: "scan 2s linear infinite",
      },
    },
  },
  plugins: [],
};
export default config;
