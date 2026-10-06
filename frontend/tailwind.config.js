/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        mono: ['"Roboto Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      colors: {
        // ── Slate Base ──
        background: 'var(--bg-color)',
        'surface-base': 'var(--surface-base)',
        'surface-elevated': 'var(--surface-elevated)',
        'surface-card': 'var(--surface-card)',
        'surface-hover': 'var(--surface-hover)',
        'on-surface': 'var(--on-surface)',
        'on-surface-variant': 'var(--on-surface-variant)',
        'on-surface-muted': 'var(--on-surface-muted)',

        // ── Borders ──
        'glass-border': 'var(--border-subtle)', 
        'border-subtle': 'var(--border-subtle)',
        'border-hover': 'var(--border-hover)',

        // ── Primary (Cobalt) ──
        primary: 'var(--accent-primary)',
        'on-primary': 'var(--on-primary-text)',
        'primary-soft': 'var(--accent-primary-soft)',
        secondary: 'var(--accent-secondary)',
        'secondary-hover': 'var(--accent-secondary-hover)',
        'secondary-soft': 'var(--accent-secondary-soft)',
        'accent-cyan': 'var(--accent-secondary)',
        'accent-violet': 'var(--accent-secondary)',

        // ── Status ──
        'status-success': 'var(--status-success)',
        'status-success-bg': 'var(--status-success-bg)',
        'status-success-border': 'var(--status-success-border)',
        'status-error': 'var(--status-error)',
        'status-error-bg': 'var(--status-error-bg)',
        'status-error-border': 'var(--status-error-border)',
        'status-warning': 'var(--status-warning)',
        'status-warning-bg': 'var(--status-warning-bg)',
        'status-warning-border': 'var(--status-warning-border)',
        'status-info': 'var(--status-info)',
        'status-info-bg': 'var(--status-info-bg)',
        'status-info-border': 'var(--status-info-border)',

        // ── Sidebar ──
        'sidebar-bg': 'var(--surface-base)',
        'sidebar-active': 'var(--surface-elevated)',
        'sidebar-active-border': 'var(--accent-primary)',
      },
      fontSize: {
        'display-lg': ['32px', { lineHeight: '40px', fontWeight: '700' }],
        'headline-lg': ['24px', { lineHeight: '32px', fontWeight: '600' }],
        'headline-md': ['20px', { lineHeight: '28px', fontWeight: '600' }],
        'body-lg': ['16px', { lineHeight: '24px', fontWeight: '400' }],
        'body-md': ['14px', { lineHeight: '20px', fontWeight: '400' }],
        'body-sm': ['13px', { lineHeight: '18px', fontWeight: '400' }],
        'label-md': ['12px', { lineHeight: '16px', fontWeight: '600' }],
        'label-sm': ['11px', { lineHeight: '14px', fontWeight: '600' }],
        caption: ['12px', { lineHeight: '16px', fontWeight: '400' }],
      },
      borderRadius: {
        sm: '0.25rem',
        DEFAULT: '0.375rem',
        md: '0.5rem',
        lg: '0.75rem',
        xl: '1rem',
        '2xl': '1.5rem',
        full: '9999px',
      },
      spacing: {
        unit: '4px',
        xs: '4px',
        sm: '8px',
        md: '16px',
        lg: '24px',
        xl: '32px',
        xxl: '48px',
        'container-max': '1280px',
        gutter: '24px',
      },
      boxShadow: {
        'level-1': 'none',
        'level-2': 'var(--shadow-level-2)',
        'level-3': 'var(--shadow-level-3)',
      },
      animation: {
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'glow-pulse': 'glow-pulse 2s ease-in-out infinite',
      },
      keyframes: {
        'glow-pulse': {
          '0%, 100%': { opacity: 1, boxShadow: '0 0 10px rgba(16, 185, 129, 0.5)' },
          '50%': { opacity: 0.6, boxShadow: '0 0 2px rgba(16, 185, 129, 0.2)' },
        }
      }
    },
  },
  plugins: [],
}
