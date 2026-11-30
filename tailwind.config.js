/**
 * VaultScribe visual system. Neutral, hairline-bordered and quiet, in the manner of
 * Linear's app shell and Vercel's Geist: color appears only where it carries meaning.
 *  - base / panel / raised: the three surface levels
 *  - fg:     text, in three strengths
 *  - line:   hairline borders
 *  - local:  on-device / air-gapped
 *  - warn:   air-gap switched off
 *  - cloud:  anything that travels to Gemini
 *  - pii:    detected personal data
 */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Geist Variable"', 'system-ui', 'Segoe UI', 'sans-serif'],
        mono: ['"Geist Mono Variable"', 'ui-monospace', 'Consolas', 'monospace'],
      },
      colors: {
        base: '#0a0a0a',
        panel: '#111111',
        raised: '#1a1a1a',
        fg: {
          DEFAULT: '#ededed',
          muted: '#a1a1a1',
          subtle: '#8f8f8f',
        },
        line: {
          DEFAULT: 'rgba(255, 255, 255, 0.08)',
          strong: 'rgba(255, 255, 255, 0.14)',
        },
        local: '#62c073',
        warn: '#ffb224',
        cloud: {
          DEFAULT: '#52a8ff',
          solid: '#0072f5',
        },
        pii: '#ffcf7a',
        danger: '#ff6166',
      },
    },
  },
  plugins: [],
}
