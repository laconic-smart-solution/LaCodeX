import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { usd, type PricingContent } from '../src/plans.ts'

const api = (process.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')
if (!api) throw new Error('Set VITE_API_BASE_URL to the workspace API.')
const response = await fetch(`${api}/api/v1/pricing`)
if (!response.ok) throw new Error(`Prices could not be loaded. HTTP ${response.status}`)
const { page, plans, enterprise, credit } = (await response.json()) as PricingContent
const currency = (page.currency ?? 'USD').toUpperCase()

const require = createRequire(import.meta.url)
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib') as typeof import('pdf-lib')

const doc = await PDFDocument.create()
doc.setTitle('Laconic AI Workspace quotation')
doc.setAuthor('Laconic')
let page = doc.addPage([595.28, 841.89])
const roman = await doc.embedFont(StandardFonts.TimesRoman)
const romanBold = await doc.embedFont(StandardFonts.TimesRomanBold)
const italic = await doc.embedFont(StandardFonts.TimesRomanItalic)
const ink = rgb(0.11, 0.098, 0.09)
const muted = rgb(0.333, 0.322, 0.302)
const hairline = rgb(0.78, 0.77, 0.75)

const left = 56
const right = 595.28 - 56
let y = 786

function draw(value: string, x: number, size: number, font = roman, color = ink) {
  page.drawText(value, { x, y, size, font, color })
}

function room(needed: number) {
  if (y - needed > 56) return
  page = doc.addPage([595.28, 841.89])
  y = 786
}

draw('Laconic', left, 14, romanBold)
y -= 26
draw('Laconic AI Workspace quotation', left, 22, roman)
y -= 20
draw('17 December 2026', left, 11, roman, muted)
const reference = 'Reference LQ-20261217'
draw(reference, right - roman.widthOfTextAtSize(reference, 11), 11, roman, muted)
y -= 16
page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 1, color: ink })
y -= 26

for (const sentence of [
  'This quotation lists the plans for Laconic AI Workspace.',
  `Each plan is for ${plans.duration_days} days. Credit can be bought on its own.`,
  credit.disclaimer,
]) {
  draw(sentence, left, 12)
  y -= 18
}

y -= 8
for (const plan of plans.plans) {
  room(120)
  draw(plan.level, left, 10, roman, muted)
  const price = `${usd(plan.price)} ${currency}`
  draw(price, right - romanBold.widthOfTextAtSize(price, 14), 14, romanBold)
  y -= 18
  draw(plan.name, left, 16, italic)
  y -= 16
  draw(plan.detail, left, 11, roman, muted)
  y -= 16
  draw(plan.includes_label, left, 11)
  y -= 15
  for (const feature of plan.features) {
    draw(feature, left + 12, 11)
    y -= 14
  }
  y -= 6
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.6, color: hairline })
  y -= 18
}

room(160)
draw('Custom', left, 10, roman, muted)
draw('Agreed price', right - romanBold.widthOfTextAtSize('Agreed price', 14), 14, romanBold)
y -= 18
draw(enterprise.name, left, 16, italic)
y -= 16
draw(enterprise.detail, left, 11, roman, muted)
y -= 16
for (const feature of enterprise.features) {
  draw(feature, left + 12, 11)
  y -= 14
}
y -= 6
page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.6, color: hairline })
y -= 22

room(80)
draw(credit.title, left, 16, italic)
y -= 18
draw(credit.description, left, 11, roman, muted)

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'Laconic-AI-Workspace-quotation.pdf')
await writeFile(out, await doc.save())
console.log(out)
