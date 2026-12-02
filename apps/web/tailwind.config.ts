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
        dim: 'var(--foreground-dimmed)',
      },
    },
  },
  plugins: [],
};

export default config;
