/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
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
        'card': '0 1px 3px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.04)',
        'card-hover': '0 4px 12px rgba(0,0,0,0.10), 0 2px 4px rgba(0,0,0,0.06)',
        'panel': '0 2px 8px rgba(0,0,0,0.08)',
      },
    },
  },
  plugins: [],
};
