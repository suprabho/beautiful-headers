// Short share links, one per channel. Each one shows the home page, and the
// browser keeps the short path, so Vercel Web Analytics counts each channel
// as its own page (/x, /ig, ...). The canonical tag in index.html still points
// at https://aura.promad.design/, so search engines index only the home page.
//
// To add a channel: add it here and add a matching rewrite in vercel.json.
export const SHARE_PATHS = {
  x: 'X (Twitter)',
  ig: 'Instagram',
  li: 'LinkedIn',
  dr: 'Dribbble',
  be: 'Behance',
  fig: 'Figma Community',
  wa: 'WhatsApp',
}
