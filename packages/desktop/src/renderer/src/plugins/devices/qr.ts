import QRCode from 'qrcode'

const QUIET = 4 // modules of white the QR standard wants on every side: the dialog around the code may be dark
const WIDE = 460 // what a medium dialog can show

/** A pairing link as a QR image, always dark on white whatever the theme. `size` grows with the link, so a module never gets too small for a phone to read (several servers make a dense code). */
export async function pairQr(text: string, level: 'L' | 'M' = 'M'): Promise<{ src: string; size: number }> {
  const across = QRCode.create(text, { errorCorrectionLevel: level }).modules.size + QUIET * 2
  const px = across * 4 > WIDE ? 3 : Math.max(4, Math.round(240 / across)) // whole pixels keep the edges sharp
  return { src: await QRCode.toDataURL(text, { errorCorrectionLevel: level, margin: QUIET, scale: px * 2 }), size: across * px }
}
