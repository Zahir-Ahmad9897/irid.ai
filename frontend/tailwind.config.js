/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      backgroundColor: {
        primary: 'var(--legacy-primary-fill)',
        'status-error': 'var(--danger-fill)',
        'status-success': 'var(--success-fill)',
      },
      transitionDuration: {
        fast: 'var(--motion-fast)',
        standard: 'var(--motion-standard)',
      },
      outlineColor: { focus: 'var(--focus-ring)' },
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
        'control-border': 'var(--control-border)',
        'border-hover': 'var(--border-hover)',

        // ── Primary (Cobalt) ──
        primary: 'var(--accent-primary)',
        'on-primary': 'var(--legacy-on-primary)',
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
        'display-lg': ['var(--text-page)', { lineHeight: 'var(--leading-page)', fontWeight: '700' }],
        'headline-lg': ['var(--text-section)', { lineHeight: 'var(--leading-section)', fontWeight: '600' }],
        'headline-md': ['var(--text-subsection)', { lineHeight: 'var(--leading-subsection)', fontWeight: '600' }],
        'body-lg': ['var(--text-body)', { lineHeight: 'var(--leading-body)', fontWeight: '400' }],
        'body-md': ['var(--text-control)', { lineHeight: 'var(--leading-control)', fontWeight: '400' }],
        'body-sm': ['var(--text-control)', { lineHeight: 'var(--leading-control)', fontWeight: '400' }],
        'label-md': ['var(--text-meta)', { lineHeight: 'var(--leading-meta)', fontWeight: '600' }],
        'label-sm': ['var(--text-meta)', { lineHeight: 'var(--leading-meta)', fontWeight: '600' }],
        caption: ['var(--text-meta)', { lineHeight: 'var(--leading-meta)', fontWeight: '400' }],
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        DEFAULT: 'var(--radius-control)',
        md: 'var(--radius-panel)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        '2xl': 'var(--radius-2xl)',
        full: '9999px',
      },
      spacing: {
        unit: 'var(--space-xs)',
        xs: 'var(--space-xs)',
        sm: 'var(--space-sm)',
        md: 'var(--space-md)',
        lg: 'var(--space-lg)',
        xl: 'var(--space-xl)',
        xxl: 'var(--space-xxl)',
        'container-max': '1280px',
        gutter: 'var(--space-lg)',
      },
      boxShadow: {
        'level-1': 'var(--shadow-level-1)',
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
