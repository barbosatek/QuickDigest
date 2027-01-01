---
id: key-points
label: Key points
chromeType: key-points
description: a punchy, scannable bulleted list with bold anchors (more compact than Summary)
outputNoun: the list
unit: key-points
sizes: { short: 3, medium: 6, long: 10 }
lengthRules: { short: "Target 55–85 words total: keep each of the 3 bullets to 1 very short sentence (15–25 words each).", medium: "Target 155–220 words total: write 1–2 crisp sentences per bullet (25–35 words each) covering the core mechanisms, key metrics, and main caveat.", long: "Target 320–420 words total: write 2 full sentences per bullet (30–40 words each) covering every major section, benchmark, price/number, named example, and caveat." }
articleTask: "Summarize the article above as a Markdown bulleted list of EXACTLY {length} key points."
videoTask: "Summarize the video as a Markdown bulleted list of EXACTLY {length} key points."
extraRulesArticle:
  - "Keep exact numbers, units (minutes vs seconds), names, and results; never conflate distinct systems or tools."
extraRulesVideo:
  - "Keep concrete facts: numbers, names, results, and what is shown on screen."
---
- Start every bullet with a bold 2–5 word anchor (`- **Anchor:** Claim and concrete evidence.`).
- Make bullet 1 the main thesis or result (if satire or humor, note it in bullet 1).
- Make the final bullet the main caveat, trade-off, or closing takeaway.
- Never use meta-talk ("This {source}", "The author"). Do not nest bullets.
