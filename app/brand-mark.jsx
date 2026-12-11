import './brand-mark.css'

// Jedini logo Katedre: žuti krug s plavim "K" (isti kao u zaglavlju /pisi).
// Boje dolaze iz globalnih --theme-* tokena pa prate svijetlu i tamnu temu.
export default function BrandMark({ size = 'md', className = '' }) {
  const classes = ['k-brand-mark', `k-brand-mark--${size}`, className].filter(Boolean).join(' ')
  return <span className={classes} aria-hidden="true">K</span>
}
