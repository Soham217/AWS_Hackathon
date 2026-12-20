/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0C1A14',
        'ink-soft': '#16281F',
        paper: '#F6F5F0',
        'paper-dim': '#EFEEE7',
        card: '#FFFFFF',
        line: '#E6E3D8',
        'line-strong': '#D6D2C3',
        muted: '#6E766F',
        accent: { DEFAULT: '#FF6B3D', soft: '#FFEDE5', pressed: '#E85A2E' },
        mint: { DEFAULT: '#0FA97E', soft: '#E2F7EF' },
        amber: { DEFAULT: '#D98A0B', soft: '#FDF2D9' },
        danger: { DEFAULT: '#D64242', soft: '#FBE8E8' },
        blue: { DEFAULT: '#3570E0', soft: '#E8EFFD' },
      },
      fontFamily: {
        sans: ['Manrope', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['Space Grotesk', 'Manrope', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      keyframes: {
        /* Enter from below — ease-out so it decelerates into place */
        'slide-up': {
          from: { opacity: '0', transform: 'translateY(10px)' },
          to:   { opacity: '1', transform: 'translateY(0)' },
        },
        /* Fade-in only — for content that doesn't have spatial origin */
        'fade-in': {
          from: { opacity: '0' },
          to:   { opacity: '1' },
        },
        /* Scale-in for modals / confirmation cards */
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.96)' },
          to:   { opacity: '1', transform: 'scale(1)' },
        },
        /* Pulsing dot for live/loading states */
        'pulse-dot': {
          '0%, 100%': { opacity: '1' },
          '50%':       { opacity: '0.4' },
        },
      },
      animation: {
        /* ease-out curves: fast start, decelerate to rest — correct for entering elements */
        'slide-up':  'slide-up 220ms cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-in':   'fade-in 180ms cubic-bezier(0.16, 1, 0.3, 1) both',
        'scale-in':  'scale-in 200ms cubic-bezier(0.16, 1, 0.3, 1) both',
        'pulse-dot': 'pulse-dot 1.4s ease-in-out infinite',
      },
      boxShadow: {
        card: '0 1px 3px rgba(12,26,20,0.06), 0 1px 2px rgba(12,26,20,0.03)',
        'card-hover': '0 6px 18px rgba(12,26,20,0.08), 0 2px 5px rgba(12,26,20,0.04)',
        panel: '0 2px 8px rgba(12,26,20,0.06)',
        lifted: '0 14px 34px rgba(12,26,20,0.10), 0 4px 10px rgba(12,26,20,0.05)',
      },
    },
  },
  plugins: [],
};
