// Usage: node scripts/make_qr.mjs <url> <output.png>
import QRCode from 'qrcode'

const [url, out] = process.argv.slice(2)
if (!url || !out) {
  console.error('usage: node scripts/make_qr.mjs <url> <output.png>')
  process.exit(1)
}
await QRCode.toFile(out, url, {
  width: 1024,
  margin: 2,
  errorCorrectionLevel: 'M',
  color: { dark: '#0e3b2a', light: '#ffffff' },
})
console.log('wrote', out, 'for', url)
