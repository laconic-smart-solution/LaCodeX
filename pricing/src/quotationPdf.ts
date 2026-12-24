import type { QuoteSummary } from './quote'

export async function downloadQuotation(summary: QuoteSummary, note: string, disclaimer: string): Promise<void> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  doc.setTitle('Laconic AI Workspace quotation')
  doc.setAuthor('Laconic')
  const page = doc.addPage([595.28, 841.89])
  const roman = await doc.embedFont(StandardFonts.TimesRoman)
  const romanBold = await doc.embedFont(StandardFonts.TimesRomanBold)
  const ink = rgb(0.09, 0.09, 0.08)
  const muted = rgb(0.47, 0.46, 0.43)
  const left = 56
  let y = 760

  const draw = (value: string, size: number, font = roman, color = ink) => {
    page.drawText(value, { x: left, y, size, font, color })
    y -= size + 10
  }

  draw('Laconic', 14, romanBold)
  y -= 6
  draw(summary.title, 22, roman)
  y -= 4
  draw(`Plan: ${summary.planText}`, 12, roman, muted)
  draw(`Duration: ${summary.duration}`, 12, roman, muted)
  draw(summary.extra, 12, roman, muted)
  if (note) draw(note, 12)
  y -= 8
  draw(`Total ${summary.totalText}`, 16, romanBold)
  y -= 6
  draw(disclaimer, 11, roman, muted)

  const bytes = await doc.save()
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'Laconic-AI-Workspace-quotation.pdf'
  link.click()
  URL.revokeObjectURL(url)
}
