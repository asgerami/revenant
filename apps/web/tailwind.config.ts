import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        background: 'var(--background)',
        foreground: 'var(--foreground)',
        'foreground-dimmed': 'var(--foreground-dimmed)',
        'spectral-green': 'var(--spectral-green)',
        border: 'var(--border)',
        panel: 'var(--panel)',
        stone: 'var(--stone)',
        moonlight: 'var(--moonlight)',
        parchment: 'var(--parchment)',
        dim: 'var(--foreground-dimmed)',
      },
      fontFamily: {
        display: ['Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', 'Georgia', 'serif'],
        mono: ['SFMono-Regular', 'Cascadia Code', 'Roboto Mono', 'Menlo', 'monospace'],
      },
      boxShadow: {
        spectral: '0 0 0 1px rgba(115, 245, 178, .2), 0 18px 60px rgba(1, 3, 10, .42)',
        stone: '0 24px 80px rgba(1, 3, 10, .38)',
      },
    },
  },
  plugins: [],
};

export default config;
